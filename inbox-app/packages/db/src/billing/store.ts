import { graceEnds, subscriptionStanding, type BillingPlan, type SubscriptionStanding } from "@app/core";
import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { basePlan, type BillingSetup } from "./config";

/** What the app remembers about billing. Everything about money itself stays at Stripe and is read there when a screen needs it. */

export type BillingCustomer = { id: string; mailboxId: string; payerId: string; stripeCustomerId: string; openCheckoutId: string | null };
const toCustomer = (row: any): BillingCustomer => ({ id: row.id, mailboxId: row.mailbox_id, payerId: row.payer_user_id, stripeCustomerId: row.stripe_customer_id, openCheckoutId: row.open_checkout_id });

export async function billingCustomer(db: Queryable, mailboxId: string, userId: string): Promise<BillingCustomer | null> {
  const [row] = await db.query("select * from billing_customers where mailbox_id = $1 and payer_user_id = $2", [mailboxId, userId]);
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
export async function saveBillingCustomer(db: Queryable, input: { mailboxId: string; userId: string; stripeCustomerId: string }): Promise<BillingCustomer> {
  const [row] = await db.query(
    `insert into billing_customers (id, mailbox_id, payer_user_id, stripe_customer_id) values ($1, $2, $3, $4)
     on conflict (mailbox_id, payer_user_id) do update set mailbox_id = excluded.mailbox_id returning *`,
    [`bcu_${randomUUID()}`, input.mailboxId, input.userId, input.stripeCustomerId],
  );
  return toCustomer(row);
}

export type EndReason = "handed_over" | "left" | "closing" | "duplicate";
export type StoredSubscription = {
  id: string; customerId: string; payerId: string; mailboxId: string; priceId: string | null; planName: string | null; status: string;
  periodEnd: Date | null; endsAt: Date | null; pastDueSince: Date | null; createdAt: Date; syncedAt: Date; endWanted: EndReason | null;
};
export const toSubscription = (row: any): StoredSubscription => ({
  id: row.stripe_subscription_id, customerId: row.customer_id, payerId: row.payer_user_id, mailboxId: row.mailbox_id, priceId: row.stripe_price_id, planName: row.plan_name, status: row.status,
  periodEnd: row.period_end, endsAt: row.ends_at, pastDueSince: row.past_due_since, createdAt: row.created_at, syncedAt: row.synced_at, endWanted: row.end_wanted,
});
export const STANDING_ORDER = "array_position(array['active','trialing','past_due','unpaid','paused','incomplete'], status) nulls last, created_at, stripe_subscription_id";

/** The subscription that counts for a mailbox: a working one before a troubled one, the older before the newer. Null when Stripe charges nothing for it. */
export async function liveSubscription(db: Queryable, mailboxId: string): Promise<StoredSubscription | null> {
  const [row] = await db.query(`select * from billing_subscriptions where mailbox_id = $1 and status not in ('canceled', 'incomplete_expired') order by ${STANDING_ORDER} limit 1`, [mailboxId]);
  return row ? toSubscription(row) : null;
}

export type MailboxPlan = {
  /** What the mailbox has now. */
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

/** The plan of a mailbox. The one place that decides it. */
export async function mailboxPlan(db: Queryable, mailboxId: string, setup: BillingSetup, now = new Date()): Promise<MailboxPlan> {
  if (!setup.on) return { plan: basePlan(setup), subscription: null, standing: null, graceUntil: null, bought: null };
  const subscription = await liveSubscription(db, mailboxId);
  if (!subscription) return { plan: setup.defaultPlan, subscription: null, standing: null, graceUntil: null, bought: null };
  const standing = subscriptionStanding(subscription, now);
  const bought = planOfSubscription(setup.plans, subscription);
  return { plan: standing === "ended" ? setup.defaultPlan : bought, subscription, standing, bought, graceUntil: subscription.status === "past_due" ? graceEnds(subscription.pastDueSince ?? now) : null };
}

/** What somebody still pays for, for the screens about closing an account and removing a mailbox. */
export type PaidFor = { mailboxId: string; mailbox: string; planName: string | null; status: string; periodEnd: Date | null; endsAt: Date | null };
export async function paidByPerson(db: Queryable, userId: string): Promise<PaidFor[]> {
  const rows = await db.query(
    `select s.*, a.email from billing_subscriptions s join mail_accounts a on a.id = s.mailbox_id where s.payer_user_id = $1 and s.status not in ('canceled', 'incomplete_expired') order by a.email, s.created_at`,
    [userId],
  );
  return rows.map((row) => ({ mailboxId: row.mailbox_id, mailbox: row.email, planName: row.plan_name, status: row.status, periodEnd: row.period_end, endsAt: row.ends_at }));
}

// ---- history ----------------------------------------------------------------

export const BILLING_EVENTS = ["started", "changed", "cancelled", "resumed", "ending", "ended", "payment_failed", "payment_fixed", "discount_added", "duplicate_ended"] as const;
export type BillingEventKind = (typeof BILLING_EVENTS)[number];
export type BillingHistoryEntry = { id: string; kind: BillingEventKind; planName: string | null; detail: Record<string, unknown>; actor: string | null; at: Date };

/** Only once per `once`: the same fact read from Stripe again is not news. */
export async function noteBilling(
  db: Queryable, entry: { mailboxId: string; kind: BillingEventKind; planName?: string | null; actorId?: string | null; detail?: Record<string, unknown>; once?: string; at?: Date },
): Promise<boolean> {
  const rows = await db.query(
    `insert into billing_history (mail_account_id, actor_id, kind, plan_name, detail, once_key, created_at)
     select id, $2, $3, $4, $5, $6, coalesce($7, now()) from mail_accounts where id = $1 on conflict (mail_account_id, once_key) do nothing returning id`,
    [entry.mailboxId, entry.actorId ?? null, entry.kind, entry.planName ?? null, JSON.stringify(entry.detail ?? {}), entry.once ?? null, entry.at ?? null],
  );
  return rows.length > 0;
}

export async function billingHistory(db: Queryable, mailboxId: string, options: { limit?: number; before?: string } = {}): Promise<{ entries: BillingHistoryEntry[]; more: boolean }> {
  const limit = options.limit ?? 50;
  const rows = await db.query(
    `select h.*, coalesce(nullif(trim(u.name), ''), u.email) as actor from billing_history h left join users u on u.id = h.actor_id
     where h.mail_account_id = $1 and ($2::bigint is null or h.id < $2::bigint) order by h.id desc limit $3`,
    [mailboxId, options.before ?? null, limit + 1],
  );
  return { entries: rows.slice(0, limit).map((row) => ({ id: String(row.id), kind: row.kind, planName: row.plan_name, detail: row.detail, actor: row.actor, at: row.created_at })), more: rows.length > limit };
}
