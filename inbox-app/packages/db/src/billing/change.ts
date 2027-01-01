import { limitsFor, overAfterChange, runsCompany, type BillingPlan, type LimitUse } from "@app/core";
import { createHash } from "node:crypto";
import { companyUsage } from "./limits";
import { changeItems, companySeats, planItemFirst } from "./seats";
import { billingRefused, CODE_UNKNOWN, findPromotion, planForSale, billingAnswer, type BillingContext, type BillingResult } from "./purchase";
import { StripeProblem, type StripeDiscount, type StripePreview, type StripeSubscription } from "./stripe";
import { liveSubscription, noteBilling, type StoredSubscription } from "./store";
import { syncBilling, withCustomer } from "./sync";

/** Changing, ending and keeping a plan. Who may do which is explained in index.ts. */

const NOTHING = billingRefused("conflict", "This company has no paid plan.");
const ONLY_PAYER = "Somebody else pays for this plan, so only they can do this. You can end it, and buy one of your own when it has ended.";

/** What is running, if this person pays for it and may still decide for the company. */
async function own({ db, actor }: BillingContext): Promise<BillingResult<{ live: StoredSubscription }>> {
  if (!runsCompany(actor.role)) return billingRefused("not_allowed", "Only the owner and admins can change the plan.");
  const live = await liveSubscription(db, actor.companyId);
  if (!live) return NOTHING;
  return live.payerId === actor.userId ? { ok: true, live } : billingRefused("not_allowed", ONLY_PAYER);
}

/** How long a shown cost may be used. It is worked out to the second, so an old one would not be what is charged. */
export const PREVIEW_MINUTES = 15;
export type PlanChangePreview = { planId: string; at: string; preview: StripePreview; /** Uses the new plan has no room for. */ over: LimitUse[] };

async function changeable(context: BillingContext, planId: string): Promise<BillingResult<{ live: StoredSubscription; current: StripeSubscription; plan: BillingPlan }>> {
  const mine = await own(context);
  if (!mine.ok) return mine;
  const plan = planForSale(context.setup, planId);
  if (!plan) return billingRefused("not_found", "That plan is not offered.");
  if (mine.live.priceId === plan.stripePrice) return billingRefused("conflict", "This is the plan you have now.");
  const read = await context.stripe.subscription(mine.live.id);
  const current = read && planItemFirst(context.setup.plans, read);
  if (!current?.itemId || !["active", "trialing"].includes(current.status)) return billingRefused("conflict", "A payment is open. Settle it first, then change the plan.");
  if (current.endsAt) return billingRefused("conflict", "Your plan is going to end. Keep it first, then change it.");
  return { ok: true, live: mine.live, current, plan };
}

/** What Stripe would charge now for the change. Changes nothing. */
export const previewPlanChange = (context: BillingContext, planId: string, now = new Date()): Promise<BillingResult<PlanChangePreview>> =>
  billingAnswer(async () => {
    const found = await changeable(context, planId);
    if (!found.ok) return found;
    const at = new Date(Math.floor(now.getTime() / 1000) * 1000);
    const seats = await companySeats(context.db, context.actor.companyId);
    const preview = await context.stripe.previewChange({ subscription: found.current, items: changeItems(found.plan, seats, found.current), at });
    return { ok: true as const, planId, at: at.toISOString(), preview, over: overAfterChange(limitsFor(found.plan, seats), await companyUsage(context.db, context.actor.companyId)) };
  });

/** Changes the plan for exactly the cost that was shown, or not at all. */
export const changePlan = (context: BillingContext, input: { planId: string; at: string; dueNow: number }, now = new Date()): Promise<BillingResult> =>
  billingAnswer(async () => {
    const at = new Date(input.at);
    const age = now.getTime() - at.getTime();
    const stale = billingRefused("conflict", "The cost was worked out a while ago or has changed. Look at it again before you confirm.");
    if (Number.isNaN(at.getTime()) || age < -60_000 || age > PREVIEW_MINUTES * 60_000) return stale;
    const found = await changeable(context, input.planId);
    if (!found.ok) return found;
    const { db, stripe, setup, actor } = context;
    const done = await withCustomer(db, found.live.customerId, async (tx) => {
      const read = await stripe.subscription(found.live.id);
      const current = read && planItemFirst(setup.plans, read);
      if (!current || current.priceId !== found.current.priceId) return stale;
      // Counted again too: somebody who joined since then changes what it costs.
      const items = changeItems(found.plan, await companySeats(tx, actor.companyId), current);
      const again = await stripe.previewChange({ subscription: current, items, at });
      if (again.dueNow !== input.dueNow) return stale;
      const key = createHash("sha256").update(`${current.id}:${current.priceId}:${found.plan.stripePrice}:${JSON.stringify(items)}:${at.toISOString()}`).digest("hex");
      await stripe.changeItems({ subscription: current, items, at, key: `change-${key}` });
      await noteBilling(tx, { companyId: actor.companyId, kind: "changed", planName: found.plan.name, actorId: actor.userId, detail: { from: found.live.planName } });
      return { ok: true as const };
    });
    if (done?.ok) await catchUp(context, found.live.customerId);
    return done ?? NOTHING;
  });

/** After a change that worked. When the reading fails the event Stripe sends will bring it; the change itself is not in doubt. */
async function catchUp({ db, stripe, setup }: BillingContext, customerId: string): Promise<void> {
  try {
    await syncBilling(db, stripe, setup, customerId);
  } catch (error) {
    if (!(error instanceof StripeProblem)) throw error;
    console.error("[billing] changed at Stripe, read again later:", error.message);
  }
}

/** Any admin may end it, and the payer always, whatever their role is by now. Paid time stays usable; with a payment open there is none, so it ends at once. */
export async function cancelPlan(context: BillingContext): Promise<BillingResult<{ endsAt: string | null }>> {
  const { db, stripe, actor } = context;
  const live = await liveSubscription(db, actor.companyId);
  if (!runsCompany(actor.role) && live?.payerId !== actor.userId) return billingRefused("not_allowed", "Only the owner, admins and whoever pays can end the plan.");
  if (!live) return NOTHING;
  return billingAnswer(async () => {
    const ended = await withCustomer(db, live.customerId, async (tx) => {
      const current = await stripe.subscription(live.id);
      const working = current !== null && ["active", "trialing"].includes(current.status);
      if (working && !current.endsAt) await stripe.endWithPeriod(live.id, true);
      if (current && !working) await stripe.endNow(live.id);
      const endsAt = working ? (current.endsAt ?? current.periodEnd)?.toISOString() ?? null : null;
      if (!current?.endsAt) await noteBilling(tx, { companyId: actor.companyId, kind: "cancelled", planName: live.planName, actorId: actor.userId, detail: { endsAt } });
      return { endsAt };
    });
    await catchUp(context, live.customerId);
    return { ok: true as const, endsAt: ended?.endsAt ?? null };
  });
}

/** Takes an ending back while the paid time still runs. */
export const resumePlan = (context: BillingContext): Promise<BillingResult> =>
  billingAnswer(async () => {
    const mine = await own(context);
    if (!mine.ok) return mine;
    const { db, stripe, actor } = context;
    const done = await withCustomer(db, mine.live.customerId, async (tx) => {
      const current = await stripe.subscription(mine.live.id);
      if (!current || !["active", "trialing"].includes(current.status)) return billingRefused("conflict", "This plan has ended. Buy it again to have it back.");
      await tx.query("update billing_subscriptions set end_wanted = null, end_wanted_at = null where stripe_subscription_id = $1", [current.id]);
      if (current.endsAt) {
        await stripe.endWithPeriod(current.id, false);
        await noteBilling(tx, { companyId: actor.companyId, kind: "resumed", planName: mine.live.planName, actorId: actor.userId });
      }
      return { ok: true as const };
    });
    if (done?.ok) await catchUp(context, mine.live.customerId);
    return done ?? NOTHING;
  });

/** The discounts on the running plan. */
export const currentDiscounts = (context: BillingContext): Promise<BillingResult<{ discounts: StripeDiscount[] }>> =>
  billingAnswer(async () => {
    const live = await liveSubscription(context.db, context.actor.companyId);
    return { ok: true as const, discounts: (live && (await context.stripe.subscription(live.id))?.discounts) || [] };
  });

/** Puts a discount code on the running plan, in place of one it has. */
export const applyDiscountCode = (context: BillingContext, code: string): Promise<BillingResult<{ discount: StripeDiscount }>> =>
  billingAnswer(async () => {
    const mine = await own(context);
    if (!mine.ok) return mine;
    const { db, stripe, actor } = context;
    const done = await withCustomer(db, mine.live.customerId, async (tx, customer) => {
      const promotion = await findPromotion(stripe, code.trim(), customer.stripeCustomerId);
      if (!promotion) return billingRefused("invalid", CODE_UNKNOWN);
      await stripe.applyPromotion(mine.live.id, promotion.id);
      await noteBilling(tx, { companyId: actor.companyId, kind: "discount_added", planName: mine.live.planName, actorId: actor.userId, detail: { discount: promotion.discount.name } });
      return { ok: true as const, discount: promotion.discount };
    });
    return done ?? NOTHING;
  });
