import { mayStillCharge } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import type { BillingSetup } from "./config";
import { BILLING_ENDINGS_JOB } from "./endings-job";
import type { Stripe } from "./stripe";
import { noteBilling, toSubscription, type EndReason } from "./store";
import { syncBilling, withCustomer } from "./sync";

export { BILLING_ENDINGS_JOB };

/**
 * Ends at Stripe what must not be charged any more: subscriptions of people
 * who left, handed over or are closing their account, and those whose records
 * are gone from here. Nothing waits for this: the account closes, the mailbox
 * goes, and this keeps trying on its own, every hour for three days and then
 * once a day, until Stripe confirms. Giving up would mean charging somebody
 * who left.
 */
export type EndingsResult = { done: number; waiting: number };

export async function runBillingEndings(db: Db, stripe: Stripe, setup: BillingSetup, now = new Date()): Promise<EndingsResult> {
  const result: EndingsResult = { done: 0, waiting: 0 };
  for (const row of await db.query("select * from billing_subscriptions where end_wanted is not null order by end_wanted_at limit 200")) {
    const wanted = toSubscription(row);
    try {
      await endWanted(db, stripe, setup, wanted.id, wanted.customerId, wanted.mailboxId, wanted.endWanted!, wanted.planName);
      result.done++;
    } catch (error) {
      result.waiting++;
      console.error("[billing] a subscription could not be ended yet:", messageOf(error));
    }
  }
  for (const row of await db.query<{ stripe_id: string; attempts: number }>("select stripe_id, attempts from billing_endings where next_try_at <= $1 order by next_try_at limit 200", [now])) {
    try {
      await endOrphan(stripe, row.stripe_id);
      await db.query("delete from billing_endings where stripe_id = $1", [row.stripe_id]);
      result.done++;
    } catch (error) {
      const wait = row.attempts < 72 ? "1 hour" : "1 day";
      await db.query("update billing_endings set attempts = attempts + 1, last_error = $2, next_try_at = $3::timestamptz + $4::interval where stripe_id = $1", [row.stripe_id, messageOf(error), now, wait]);
      result.waiting++;
      console.error("[billing] a subscription without records here could not be ended yet:", messageOf(error));
    }
  }
  return result;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** With an overdue payment Stripe goes on trying the card for the open invoice, even when the subscription is to end with its period. So that one ends now. */
async function endWanted(db: Db, stripe: Stripe, setup: BillingSetup, id: string, customerId: string, mailboxId: string, why: EndReason, planName: string | null): Promise<void> {
  await withCustomer(db, customerId, async (tx) => {
    // Read again under the lock: the payer may have decided to stay in the meantime.
    const [row] = await tx.query("select end_wanted from billing_subscriptions where stripe_subscription_id = $1 for update", [id]);
    if (row?.end_wanted !== why) return;
    const current = await stripe.subscription(id);
    if (current && mayStillCharge(current.status)) {
      const now = why === "duplicate" || !["active", "trialing"].includes(current.status);
      if (now) await stripe.endNow(id);
      else if (!current.endsAt) await stripe.endWithPeriod(id, true);
      await noteBilling(tx, { mailboxId, kind: why === "duplicate" ? "duplicate_ended" : "ending", planName, detail: { why, ...(now ? {} : { endsAt: (current.endsAt ?? current.periodEnd)?.toISOString() }) } });
    }
    await tx.query("update billing_subscriptions set end_wanted = null, end_wanted_at = null where stripe_subscription_id = $1", [id]);
  });
  await syncBilling(db, stripe, setup, customerId);
}

/** The records are gone, so nobody can use the rest of the period: it ends at once, and nothing is collected any more. */
async function endOrphan(stripe: Stripe, stripeId: string): Promise<void> {
  if (stripeId.startsWith("sub_")) return stripe.endNow(stripeId);
  // A purchase that was still open. If it was finished in the last moment, what it started ends too.
  await stripe.expireCheckout(stripeId);
  const subscription = await stripe.checkoutSubscription(stripeId);
  if (subscription) await stripe.endNow(subscription);
}

/** A subscription this installation made for a customer it has no record of any more. */
export async function endUnknown(db: Queryable, subscriptionId: string): Promise<void> {
  await db.query("insert into billing_endings (stripe_id) values ($1) on conflict (stripe_id) do nothing", [subscriptionId]);
  await enqueue(db, { type: BILLING_ENDINGS_JOB, key: `billing-endings:${subscriptionId}:unknown`, maxAttempts: 5 });
}

export async function endingsWaiting(db: Queryable): Promise<number> {
  const [row] = await db.query<{ n: number }>("select ((select count(*) from billing_endings) + (select count(*) from billing_subscriptions where end_wanted is not null))::int as n");
  return row!.n;
}

/** The next look at what is still waiting. One per hour, however often this is called. */
export async function queueNextEndings(db: Queryable, now = new Date()): Promise<void> {
  const slot = Math.floor(now.getTime() / 3_600_000) + 1;
  await enqueue(db, { type: BILLING_ENDINGS_JOB, key: `billing-endings:hour:${slot}`, runAt: new Date(slot * 3_600_000), maxAttempts: 5 });
}
