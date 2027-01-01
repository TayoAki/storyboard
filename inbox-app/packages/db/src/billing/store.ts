import { graceEnds, subscriptionStanding, type BillingPlan, type SubscriptionStanding } from "@app/core";
import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { basePlan, type BillingSetup } from "./config";

/** What the app remembers about billing. Everything about money itself stays at Stripe and is read there when a screen needs it. */

export type BillingCustomer = { id: string; companyId: string; payerId: string; stripeCustomerId: string; openCheckoutId: string | null };
const toCustomer = (row: any): BillingCustomer => ({ id: row.id, companyId: row.organization_id, payerId: row.payer_user_id, stripeCustomerId: row.stripe_customer_id, openCheckoutId: row.open_checkout_id });

export async function billingCustomer(db: Queryable, companyId: string, userId: string): Promise<BillingCustomer | null> {
  const [row] = await db.query("select * from billing_customers where organization_id = $1 and payer_user_id = $2", [companyId, userId]);
  return row ? toCustomer(row) : null;
}
export async function customerByStripeId(db: Queryable, stripeCustomerId: string): Promise<BillingCustomer | null> {
  const [row] = await db.query("select * from billing_customers where stripe_customer_id = $1", [stripeCustomerId]);
  return row ? toCustomer(row) : null;
}
export async function customerById(db: Queryable, id: string, lock = false): Promise<BillingCustomer | null> {
  const [row] = await db.query(`select * from billing_customers where id = $1 ${lock ? "for update" : ""}`, [id]);
  return row ? toCustomer(row) : null;
}
/** Two people pressing the button at once, or one twice, get the same record. */
export async function saveBillingCustomer(db: Queryable, input: { companyId: string; userId: string; stripeCustomerId: string }): Promise<BillingCustomer> {
  const [row] = await db.query(
    `insert into billing_customers (id, organization_id, payer_user_id, stripe_customer_id) values ($1, $2, $3, $4)
     on conflict (organization_id, payer_user_id) do update set organization_id = excluded.organization_id returning *`,
    [`bcu_${randomUUID()}`, input.companyId, input.userId, input.stripeCustomerId],
  );
  return toCustomer(row);
}

export type EndReason = "handed_over" | "left" | "closing" | "duplicate";
export type StoredSubscription = {
  id: string; customerId: string; payerId: string; companyId: string; priceId: string | null; planName: string | null; status: string;
  periodEnd: Date | null; endsAt: Date | null; pastDueSince: Date | null; /** What is charged for, as Stripe last said. */ people: number; extraMailboxes: number; createdAt: Date; syncedAt: Date; endWanted: EndReason | null;
};
export const toSubscription = (row: any): StoredSubscription => ({
  id: row.stripe_subscription_id, customerId: row.customer_id, payerId: row.payer_user_id, companyId: row.organization_id, priceId: row.stripe_price_id, planName: row.plan_name, status: row.status,
  periodEnd: row.period_end, endsAt: row.ends_at, pastDueSince: row.past_due_since, people: row.people, extraMailboxes: row.extra_mailboxes, createdAt: row.created_at, syncedAt: row.synced_at, endWanted: row.end_wanted,
});
export const STANDING_ORDER = "array_position(array['active','trialing','past_due','unpaid','paused','incomplete'], status) nulls last, created_at, stripe_subscription_id";

/** The subscription that counts for a company: a working one before a troubled one, the older before the newer. Null when Stripe charges nothing for it. */
export async function liveSubscription(db: Queryable, companyId: string): Promise<StoredSubscription | null> {
  const [row] = await db.query(`select * from billing_subscriptions where organization_id = $1 and status not in ('canceled', 'incomplete_expired') order by ${STANDING_ORDER} limit 1`, [companyId]);
  return row ? toSubscription(row) : null;
}

export type CompanyPlan = {
  /** What the company has now. */
  plan: BillingPlan;
  subscription: StoredSubscription | null;
  standing: SubscriptionStanding | null;
  /** Until when the paid plan is kept although a payment is overdue. */
  graceUntil: Date | null;
  /** The plan that was bought, also while an overdue payment keeps it from counting. */
  bought: BillingPlan | null;
};

/** A plan somebody pays for but the operator no longer lists: it keeps its name and limits nothing, because what was promised is not known any more. */
export function planOfSubscription(plans: BillingPlan[], subscription: Pick<StoredSubscription, "priceId" | "planName">): BillingPlan {
  return plans.find((plan) => plan.stripePrice !== null && plan.stripePrice === subscription.priceId)
    ?? { id: "former", name: subscription.planName ?? "A plan that is no longer offered", price: "", includes: [], stripePrice: subscription.priceId, isDefault: false, limits: {} };
}

/** The plan of a company. The one place that decides it. */
export async function companyPlan(db: Queryable, companyId: string, setup: BillingSetup, now = new Date()): Promise<CompanyPlan> {
  if (!setup.on) return { plan: basePlan(setup), subscription: null, standing: null, graceUntil: null, bought: null };
  const subscription = await liveSubscription(db, companyId);
  if (!subscription) return { plan: setup.defaultPlan, subscription: null, standing: null, graceUntil: null, bought: null };
  const standing = subscriptionStanding(subscription, now);
  const bought = planOfSubscription(setup.plans, subscription);
  return { plan: standing === "ended" ? setup.defaultPlan : bought, subscription, standing, bought, graceUntil: subscription.status === "past_due" ? graceEnds(subscription.pastDueSince ?? now) : null };
}

export async function companyOfMailbox(db: Queryable, mailboxId: string): Promise<string | null> {
  return (await db.query<{ organization_id: string }>("select organization_id from mail_accounts where id = $1", [mailboxId]))[0]?.organization_id ?? null;
}
/** The plan a mailbox works under: that of its company. */
export async function mailboxPlan(db: Queryable, mailboxId: string, setup: BillingSetup, now = new Date()): Promise<CompanyPlan> {
  // Asked only where plans are sold. A mailbox that is gone is on the plan nobody pays for.
  return companyPlan(db, setup.on ? ((await companyOfMailbox(db, mailboxId)) ?? "") : "", setup, now);
}

/** What somebody still pays for, for the screens about closing an account and leaving a company. */
export type PaidFor = { companyId: string; company: string; planName: string | null; status: string; periodEnd: Date | null; endsAt: Date | null };
export async function paidByPerson(db: Queryable, userId: string): Promise<PaidFor[]> {
  const rows = await db.query(
    `select s.*, c.name as company from billing_subscriptions s join organizations c on c.id = s.organization_id where s.payer_user_id = $1 and s.status not in ('canceled', 'incomplete_expired') order by c.name, s.created_at`,
    [userId],
  );
  return rows.map((row) => ({ companyId: row.organization_id, company: row.company, planName: row.plan_name, status: row.status, periodEnd: row.period_end, endsAt: row.ends_at }));
}

// ---- history ----------------------------------------------------------------

export const BILLING_EVENTS = ["started", "changed", "cancelled", "resumed", "ending", "ended", "payment_failed", "payment_fixed", "discount_added", "duplicate_ended"] as const;
export type BillingEventKind = (typeof BILLING_EVENTS)[number];
export type BillingHistoryEntry = { id: string; kind: BillingEventKind; planName: string | null; detail: Record<string, unknown>; actor: string | null; at: Date };

/** Only once per `once`: the same fact read from Stripe again is not news. */
export async function noteBilling(
  db: Queryable, entry: { companyId: string; kind: BillingEventKind; planName?: string | null; actorId?: string | null; detail?: Record<string, unknown>; once?: string; at?: Date },
): Promise<boolean> {
  const rows = await db.query(
    `insert into billing_history (organization_id, actor_id, kind, plan_name, detail, once_key, created_at)
     select id, $2, $3, $4, $5, $6, coalesce($7, now()) from organizations where id = $1 on conflict (organization_id, once_key) do nothing returning id`,
    [entry.companyId, entry.actorId ?? null, entry.kind, entry.planName ?? null, JSON.stringify(entry.detail ?? {}), entry.once ?? null, entry.at ?? null],
  );
  return rows.length > 0;
}

export async function billingHistory(db: Queryable, companyId: string, options: { limit?: number; before?: string } = {}): Promise<{ entries: BillingHistoryEntry[]; more: boolean }> {
  const limit = options.limit ?? 50;
  const rows = await db.query(
    `select h.*, coalesce(nullif(trim(u.name), ''), u.email) as actor from billing_history h left join users u on u.id = h.actor_id
     where h.organization_id = $1 and ($2::bigint is null or h.id < $2::bigint) order by h.id desc limit $3`,
    [companyId, options.before ?? null, limit + 1],
  );
  return { entries: rows.slice(0, limit).map((row) => ({ id: String(row.id), kind: row.kind, planName: row.plan_name, detail: row.detail, actor: row.actor, at: row.created_at })), more: rows.length > limit };
}
