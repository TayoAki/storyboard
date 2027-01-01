import { mayStillCharge, seatQuantities, type BillingPlan, type Seats } from "@app/core";
import type { Db, Queryable } from "../db";
import type { BillingSetup } from "./config";
import type { Stripe, StripeItemChange, StripeSubscription } from "./stripe";
import { liveSubscription, planOfSubscription } from "./store";
import { syncBilling, withCustomer } from "./sync";

/** How many people and mailboxes a company pays for, and keeping Stripe told. */
export const BILLING_SEATS_JOB = "billing-seats";

/** Somebody who was invited but has no mailbox yet is not paid for, and neither is an admin who only looks after the company. */
export async function companySeats(db: Queryable, companyId: string): Promise<Seats> {
  const [row] = await db.query<Seats>(
    `select (select count(distinct m.user_id)::int from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where a.organization_id = $1) as people,
            (select count(*)::int from mail_accounts where organization_id = $1) as mailboxes`,
    [companyId],
  );
  return row!;
}

/** Stripe returns what is charged for in no promised order. The plan goes first; what is left is extra mailboxes. */
export function planItemFirst(plans: BillingPlan[], subscription: StripeSubscription): StripeSubscription {
  const plan = subscription.items.find((item) => plans.some((entry) => entry.stripePrice === item.priceId));
  if (!plan || plan === subscription.items[0]) return subscription;
  return { ...subscription, items: [plan, ...subscription.items.filter((item) => item !== plan)], itemId: plan.id, priceId: plan.priceId };
}

export function buyItems(plan: BillingPlan & { stripePrice: string }, seats: Seats): { price: string; quantity: number }[] {
  const { people, extraMailboxes } = seatQuantities(plan, seats);
  return [{ price: plan.stripePrice, quantity: people }, ...(extraMailboxes ? [{ price: plan.extraMailboxPrice!, quantity: extraMailboxes }] : [])];
}

/** What to change so that `current` becomes this plan for this many. `current` has its plan first. */
export function changeItems(plan: BillingPlan, seats: Seats, current: StripeSubscription): StripeItemChange[] {
  const { people, extraMailboxes } = seatQuantities(plan, seats);
  const [main, ...extras] = current.items;
  const held = extras.find((item) => item.priceId === plan.extraMailboxPrice) ?? extras[0];
  return [
    { ...(main ? { id: main.id } : {}), price: plan.stripePrice!, quantity: people },
    ...(extraMailboxes ? [{ ...(held ? { id: held.id } : {}), price: plan.extraMailboxPrice!, quantity: extraMailboxes }] : []),
    ...extras.filter((item) => !extraMailboxes || item !== held).map((item) => ({ id: item.id, deleted: true as const })),
  ];
}

/** Tells Stripe how many there are now. It sets numbers rather than adding to them, so doing it twice changes nothing. */
export async function updateSeats(db: Db, stripe: Stripe, setup: BillingSetup, companyId: string): Promise<"changed" | "same" | "none"> {
  const live = await liveSubscription(db, companyId);
  if (!live) return "none";
  const plan = planOfSubscription(setup.plans, live);
  if (!plan.perPerson) return "none";
  const outcome = await withCustomer(db, live.customerId, async (tx) => {
    const read = await stripe.subscription(live.id);
    if (!read || !mayStillCharge(read.status) || read.status === "incomplete") return "none" as const;
    const current = planItemFirst(setup.plans, read);
    // The plan was changed a moment ago and is not written down here yet: the reading that follows asks again.
    if (current.priceId !== plan.stripePrice) return "none" as const;
    const want = changeItems(plan, await companySeats(tx, companyId), current);
    const same = want.length === current.items.length && want.every((item, index) => !("deleted" in item) && item.price === current.items[index]!.priceId && item.quantity === current.items[index]!.quantity);
    if (same) return "same" as const;
    await stripe.countItems(live.id, want);
    return "changed" as const;
  });
  if (outcome === "changed") await syncBilling(db, stripe, setup, live.customerId);
  return outcome ?? "none";
}
