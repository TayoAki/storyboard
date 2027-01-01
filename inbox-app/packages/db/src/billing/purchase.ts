import { runsCompany, type BillingPlan } from "@app/core";
import { createHash, randomUUID } from "node:crypto";
import type { Db, Queryable } from "../db";
import type { BillingSetup } from "./config";
import { buyItems, companySeats } from "./seats";
import { StripeProblem, type PortalTask, type Stripe, type StripeInvoice } from "./stripe";
import { billingCustomer, customerById, liveSubscription, saveBillingCustomer, type BillingCustomer } from "./store";
import { syncBilling, syncCompanyBilling, withCustomer } from "./sync";

/** Buying a plan, and the ways to Stripe's own pages. Card details are typed there and never reach this app. */
/** The person, and their part in the company whose plan it is. */
export type BillingActor = { userId: string; email: string; companyId: string; role: string };
export type BillingContext = { db: Db; stripe: Stripe; setup: Extract<BillingSetup, { on: true }>; actor: BillingActor };
export type BillingRefusal = { ok: false; code: "not_allowed" | "not_found" | "invalid" | "conflict" | "unavailable"; error: string };
export type BillingResult<T = object> = ({ ok: true } & T) | BillingRefusal;
export const billingRefused = (code: BillingRefusal["code"], error: string): BillingRefusal => ({ ok: false, code, error });

export const NOT_REACHED = "Stripe, which handles payments, cannot be reached just now. Nothing was changed. Try again in a few minutes.";
/** Runs something that talks to Stripe and turns its problems into an answer a person can read. */
export async function billingAnswer<T>(work: () => Promise<BillingResult<T>>): Promise<BillingResult<T>> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof StripeProblem)) throw error;
    if (error.kind === "unavailable") return billingRefused("unavailable", NOT_REACHED);
    if (error.status === 402) return billingRefused("conflict", "The payment did not go through, so nothing was changed. Check your payment method at Stripe and try again.");
    console.error("[billing] Stripe refused a request:", error.code, error.message);
    return billingRefused("conflict", "Stripe did not accept this. Nothing was changed. Whoever runs this app can see the reason in the server’s log.");
  }
}

export const planForSale = (setup: BillingContext["setup"], planId: string): (BillingPlan & { stripePrice: string }) | null => {
  const plan = setup.plans.find((entry) => entry.id === planId);
  return plan?.stripePrice ? { ...plan, stripePrice: plan.stripePrice } : null;
};
export const CODE_UNKNOWN = "This code does not exist, or it is not valid any more.";
export const usableCode = (code: string) => /^[A-Za-z0-9_-]{1,100}$/.test(code);

/** A code that works for this customer, or null. A code made for somebody else is treated as unknown. */
export async function findPromotion(stripe: Stripe, code: string, stripeCustomerId: string | null) {
  if (!usableCode(code)) return null;
  const found = await stripe.promotion(code);
  return found && (found.customerId === null || found.customerId === stripeCustomerId) ? found : null;
}

/** The free days are for a company that never had a plan, bought by somebody who never had one either. */
export async function mayTry(db: Queryable, actor: Pick<BillingActor, "companyId" | "userId">): Promise<boolean> {
  return !(await db.query("select 1 from billing_subscriptions where organization_id = $1 or payer_user_id = $2 limit 1", [actor.companyId, actor.userId])).length;
}

/** Sends the person to Stripe's page to pay. The plan starts when Stripe says it was paid, never when somebody comes back from there. */
export async function startCheckout({ db, stripe, setup, actor }: BillingContext, input: { planId: string; code?: string | null }): Promise<BillingResult<{ url: string }>> {
  if (!runsCompany(actor.role)) return billingRefused("not_allowed", "Only the owner and admins of the company can buy a plan.");
  const plan = planForSale(setup, input.planId);
  if (!plan) return billingRefused("not_found", "That plan is not offered.");
  return billingAnswer(async () => {
    const live = await liveSubscription(db, actor.companyId);
    if (live && live.status !== "incomplete") return billingRefused("conflict", live.endsAt ? "The plan this company has now is still running. A new one can be bought when it has ended." : "This company has a plan already. Change that one instead.");
    const email = actor.email;
    let customer = await billingCustomer(db, actor.companyId, actor.userId);
    if (!customer) {
      const key = createHash("sha256").update(JSON.stringify([setup.origin, actor.companyId, actor.userId, email])).digest("hex");
      const stripeCustomerId = await stripe.createCustomer({ email, installation: setup.origin, key: `customer-${key}` });
      customer = await saveBillingCustomer(db, { companyId: actor.companyId, userId: actor.userId, stripeCustomerId });
    }
    const promotion = input.code?.trim() ? await findPromotion(stripe, input.code.trim(), customer.stripeCustomerId) : null;
    if (input.code?.trim() && !promotion) return billingRefused("invalid", CODE_UNKNOWN);
    const prices = await Promise.all([plan.stripePrice, ...(plan.extraMailboxPrice ? [plan.extraMailboxPrice] : [])].map((id) => stripe.price(id)));
    if (prices.some((price) => !price.active)) return billingRefused("conflict", "That plan cannot be bought just now.");
    if (await closeOpenPurchases({ db, stripe, setup, actor })) return billingRefused("conflict", "A purchase for this company has just been finished. Look at the plan it has now.");
    const seats = await companySeats(db, actor.companyId);
    const trialDays = plan.trialDays && (await mayTry(db, actor)) ? plan.trialDays : null;
    const made = await withCustomer(db, customer.id, async (tx, held) => {
      const session = await stripe.startCheckout({
        customerId: held.stripeCustomerId, items: buyItems(plan, seats), trialDays, promotionId: promotion?.id, installation: setup.origin, automaticTax: setup.automaticTax, key: `checkout-${randomUUID()}`,
        successUrl: `${setup.origin}/billing/return`, cancelUrl: `${setup.origin}/billing/plans/${plan.id}`,
      });
      const other = held.openCheckoutId;
      await tx.query("update billing_customers set open_checkout_id = $2 where id = $1", [held.id, session.id]);
      if (other) await stripe.expireCheckout(other); // the same button pressed twice: the earlier page stops working
      return session.url;
    });
    return made ? { ok: true as const, url: made } : billingRefused("not_found", "This company is not here any more.");
  });
}

/** At most one purchase can be under way for a mailbox. True when one turned out to be finished already. */
async function closeOpenPurchases({ db, stripe, setup, actor }: BillingContext): Promise<boolean> {
  let finished = false;
  for (const row of await db.query<{ id: string }>("select id from billing_customers where organization_id = $1 and open_checkout_id is not null", [actor.companyId])) {
    const paid = await withCustomer(db, row.id, async (tx, customer) => {
      if (!customer.openCheckoutId) return false;
      if (!(await stripe.expireCheckout(customer.openCheckoutId)) && (await stripe.checkoutSubscription(customer.openCheckoutId))) return true;
      await tx.query("update billing_customers set open_checkout_id = null where id = $1", [customer.id]);
      return false;
    });
    if (!paid) continue;
    await syncBilling(db, stripe, setup, row.id);
    finished = (await liveSubscription(db, actor.companyId)) !== null || finished;
  }
  return finished;
}

/** Looks at Stripe again without waiting for its event, for somebody who just came back from paying. */
export const refreshBilling = ({ db, stripe, setup, actor }: BillingContext): Promise<BillingResult> =>
  billingAnswer(async () => {
    await syncCompanyBilling(db, stripe, setup, actor.companyId);
    return { ok: true as const };
  });

const PORTAL_RETURN: Record<string, string> = { payment_method_update: "/billing/payment", customer_update: "/billing/details" };
/** Stripe's page with the person's own payment method, details and invoices. Nobody can open somebody else's. */
export async function openPortal({ db, stripe, setup, actor }: BillingContext, task: PortalTask): Promise<BillingResult<{ url: string }>> {
  const customer = await billingCustomer(db, actor.companyId, actor.userId);
  if (!customer) return billingRefused("not_found", "You have not paid for anything here, so there is nothing of yours at Stripe.");
  return billingAnswer(async () => ({ ok: true as const, url: await stripe.portal({ customerId: customer.stripeCustomerId, returnUrl: `${setup.origin}${(task && PORTAL_RETURN[task]) ?? "/billing"}`, task }) }));
}

/** Whose invoices somebody may see: their own; otherwise, as an admin, those of whoever pays now. `own` also gives the way to the documents, which carry the payer's address and open without signing in. */
export async function invoiceSource({ db, actor }: Pick<BillingContext, "db" | "actor">): Promise<{ customer: BillingCustomer; own: boolean } | null> {
  const mine = await billingCustomer(db, actor.companyId, actor.userId);
  const live = await liveSubscription(db, actor.companyId);
  if (mine && (!live || live.payerId === actor.userId || !runsCompany(actor.role))) return { customer: mine, own: true };
  if (!runsCompany(actor.role)) return null;
  const theirs = live ? await customerById(db, live.customerId) : null;
  return theirs ? { customer: theirs, own: theirs.payerId === actor.userId } : null;
}
const withoutLinks = (invoice: StripeInvoice): StripeInvoice => ({ ...invoice, pageUrl: null, pdfUrl: null });

export async function listBillingInvoices(context: BillingContext, after?: string): Promise<BillingResult<{ invoices: StripeInvoice[]; more: boolean; own: boolean }>> {
  const source = await invoiceSource(context);
  if (!source) return { ok: true, invoices: [], more: false, own: true };
  return billingAnswer(async () => {
    const { invoices, more } = await context.stripe.invoices(source.customer.stripeCustomerId, 24, after);
    return { ok: true as const, more, own: source.own, invoices: source.own ? invoices : invoices.map(withoutLinks) };
  });
}
export async function getBillingInvoice(context: BillingContext, id: string): Promise<BillingResult<{ invoice: StripeInvoice; own: boolean }>> {
  const source = await invoiceSource(context);
  const missing = billingRefused("not_found", "There is no such invoice.");
  if (!source) return missing;
  return billingAnswer(async () => {
    const invoice = await context.stripe.invoice(source.customer.stripeCustomerId, id);
    return invoice ? { ok: true as const, invoice: source.own ? invoice : withoutLinks(invoice), own: source.own } : missing;
  });
}
