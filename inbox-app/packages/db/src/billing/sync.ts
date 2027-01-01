import { mayStillCharge } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import type { BillingSetup } from "./config";
import { BILLING_SEATS_JOB, planItemFirst } from "./seats";
import type { Stripe, StripeSubscription } from "./stripe";
import { customerById, liveSubscription, noteBilling, planOfSubscription, toSubscription, type BillingCustomer, type BillingEventKind, type StoredSubscription } from "./store";
import { BILLING_ENDINGS_JOB } from "./endings-job";

export const BILLING_SYNC_JOB = "billing-sync";
export const queueBillingSync = (db: Queryable, customerId: string, reason: string) =>
  enqueue(db, { type: BILLING_SYNC_JOB, key: `billing-sync:${customerId}:${reason}`, payload: { customerId }, maxAttempts: 8 });

export const BILLING_DAILY_JOB = "billing-daily";
/** One a day, for as long as anybody pays. */
async function queueDailyCheck(db: Queryable, now = new Date()): Promise<void> {
  const day = Math.floor(now.getTime() / 86_400_000) + 1;
  await enqueue(db, { type: BILLING_DAILY_JOB, key: `billing-daily:${day}`, runAt: new Date(day * 86_400_000), maxAttempts: 5 });
}
/** Looks again at everybody who pays, in case events were lost: the endpoint switched off, or Stripe out of reach for longer than a job is tried. */
export async function checkEverybodyWhoPays(db: Db, now = new Date()): Promise<number> {
  const rows = await db.query<{ id: string }>("select distinct customer_id as id from billing_subscriptions where status not in ('canceled', 'incomplete_expired')");
  if (rows.length) await queueDailyCheck(db, now); // first, so a failure below cannot end the chain
  for (const row of rows) await queueBillingSync(db, row.id, `day-${Math.floor(now.getTime() / 86_400_000)}`);
  return rows.length;
}

/**
 * Reads everything about one customer from Stripe and writes it down.
 *
 * The customer's row is locked before Stripe is asked, and until the answer
 * is stored. Two of these at once therefore take turns, and the later one
 * also asked later: an older answer can never overwrite a newer one, however
 * the events that caused them arrived.
 */
export async function syncBilling(db: Db, stripe: Stripe, setup: BillingSetup, customerId: string): Promise<"synced" | "gone"> {
  return db.tx(async (tx) => {
    const customer = await customerById(tx, customerId, true);
    if (!customer) return "gone";
    const found = await stripe.subscriptions(customer.stripeCustomerId);
    for (const subscription of found) await store(tx, setup, customer, planItemFirst(setup.plans, subscription));
    // Stripe forgets nothing it has made, so one that is missing there was deleted by hand. It charges nothing any more.
    await tx.query("update billing_subscriptions set status = 'canceled', ends_at = coalesce(ends_at, now()), end_wanted = null, synced_at = now() where customer_id = $1 and status not in ('canceled', 'incomplete_expired') and not (stripe_subscription_id = any($2))", [customer.id, found.map((entry) => entry.id)]);
    if (customer.openCheckoutId && found.some((entry) => entry.status !== "incomplete_expired" && Date.now() - entry.createdAt.getTime() < 86_400_000)) {
      await tx.query("update billing_customers set open_checkout_id = null where id = $1", [customer.id]);
    }
    await onlyOne(tx, customer.companyId);
    if (found.some((entry) => mayStillCharge(entry.status))) await queueDailyCheck(tx);
    return "synced";
  });
}

async function store(tx: Queryable, setup: BillingSetup, customer: { id: string; companyId: string; payerId: string }, now: StripeSubscription): Promise<void> {
  const [held] = await tx.query("select * from billing_subscriptions where stripe_subscription_id = $1 for update", [now.id]);
  const before: StoredSubscription | null = held ? toSubscription(held) : null;
  const planName = planOfSubscription(setup.plans, { priceId: now.priceId, planName: before?.priceId === now.priceId ? before.planName : null }).name;
  await tx.query(
    `insert into billing_subscriptions (stripe_subscription_id, customer_id, payer_user_id, organization_id, stripe_price_id, plan_name, status, period_end, ends_at, past_due_since, created_at, people, extra_mailboxes)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     on conflict (stripe_subscription_id) do update set stripe_price_id = excluded.stripe_price_id, plan_name = excluded.plan_name, status = excluded.status, period_end = excluded.period_end,
       ends_at = excluded.ends_at, past_due_since = excluded.past_due_since, people = excluded.people, extra_mailboxes = excluded.extra_mailboxes, synced_at = now(),
       end_wanted = case when excluded.status in ('canceled', 'incomplete_expired') then null else billing_subscriptions.end_wanted end`,
    [now.id, customer.id, customer.payerId, customer.companyId, now.priceId, planName, now.status, now.periodEnd, now.endsAt, now.status === "past_due" ? (now.pastDueSince ?? before?.pastDueSince ?? new Date()) : null, now.createdAt, now.items[0]?.quantity ?? 1, now.items.slice(1).reduce((sum, item) => sum + item.quantity, 0)],
  );
  await tellHistory(tx, customer.companyId, before, now, planName);
  // People may have come or gone while it was being paid for.
  if (isWorking(now.status) && !before) await enqueue(tx, { type: BILLING_SEATS_JOB, key: `billing-seats:${customer.companyId}:${now.id}`, payload: { companyId: customer.companyId }, maxAttempts: 8 });
  if (!mayStillCharge(now.status) || before) return;
  // Bought, and in the meantime the buyer left the company or asked to close their account: the triggers had nothing to end yet.
  const [state] = await tx.query("select exists (select 1 from organization_members where organization_id = $1 and user_id = $2) as member, exists (select 1 from account_closures where user_id = $2) as closing", [customer.companyId, customer.payerId]);
  if (!state!.member || state!.closing) await wantEnd(tx, now.id, state!.closing ? "closing" : "left");
}

export async function wantEnd(tx: Queryable, subscriptionId: string, why: "closing" | "left" | "duplicate"): Promise<void> {
  await tx.query("update billing_subscriptions set end_wanted = $2, end_wanted_at = now() where stripe_subscription_id = $1 and end_wanted is null", [subscriptionId, why]);
  await enqueue(tx, { type: BILLING_ENDINGS_JOB, key: `billing-endings:${subscriptionId}:${why}`, maxAttempts: 5 });
}

/** Written from the difference between the two states, never from the name of an event. What somebody did here was written with their name a moment ago (change.ts) and is not said twice. */
async function tellHistory(tx: Queryable, companyId: string, before: StoredSubscription | null, now: StripeSubscription, planName: string): Promise<void> {
  const note = (kind: BillingEventKind, once?: string, detail: Record<string, unknown> = {}) => noteBilling(tx, { companyId, kind, planName, detail, once: once && `${now.id}:${once}` });
  const said = async (...kinds: BillingEventKind[]) => (await tx.query("select 1 from billing_history where organization_id = $1 and kind = any($2) and created_at > now() - interval '10 minutes'", [companyId, kinds])).length > 0;
  const working = isWorking(now.status);
  if (working || now.status === "past_due") await note("started", "started");
  if (before && before.priceId !== now.priceId && !(await said("changed"))) await note("changed", undefined, { from: before.planName });
  if (now.status === "past_due" && before?.status !== "past_due") await note("payment_failed", `failed:${now.latestInvoiceId}`);
  if (before?.status === "past_due" && working) await note("payment_fixed", `fixed:${before.pastDueSince?.toISOString()}`);
  if (now.status === "canceled") await note("ended", "ended");
  else if (working && now.endsAt && !before?.endsAt && !(await said("cancelled", "ending"))) await note("ending", undefined, { endsAt: now.endsAt.toISOString() });
  else if (working && before?.endsAt && !now.endsAt && !(await said("resumed"))) await note("resumed");
}
const isWorking = (status: string) => status === "active" || status === "trialing";

/** Takes a customer's turn for a change at Stripe, so nothing is read or changed for them meanwhile. Follow it with syncBilling. */
export async function withCustomer<T>(db: Db, customerId: string, work: (tx: Queryable, customer: BillingCustomer) => Promise<T>): Promise<T | null> {
  return db.tx(async (tx) => {
    const customer = await customerById(tx, customerId, true);
    return customer ? work(tx, customer) : null;
  });
}

/** Reads again for everybody who has ever paid for this company. */
export async function syncCompanyBilling(db: Db, stripe: Stripe, setup: BillingSetup, companyId: string): Promise<void> {
  for (const row of await db.query<{ id: string }>("select id from billing_customers where organization_id = $1 order by created_at", [companyId])) await syncBilling(db, stripe, setup, row.id);
}

/** Two purchases finished at the same moment would charge twice for one company. The older one stays. */
async function onlyOne(tx: Queryable, companyId: string): Promise<void> {
  // Another payer's purchase may be stored at this very moment: one company at a time.
  await tx.query("select pg_advisory_xact_lock(hashtext('billing:' || $1))", [companyId]);
  const live = await liveSubscription(tx, companyId);
  if (!live) return;
  const others = await tx.query<{ id: string }>("select stripe_subscription_id as id from billing_subscriptions where organization_id = $1 and stripe_subscription_id <> $2 and status in ('active', 'trialing', 'past_due') and ends_at is null and end_wanted is null", [companyId, live.id]);
  if (live.endsAt) return; // the next one was bought early on purpose
  for (const other of others) await wantEnd(tx, other.id, "duplicate");
}
