import type { StripeAccess } from "./config";
import { stripeHttp } from "./stripe-http";

/**
 * Everything the app asks of Stripe, and nothing more. The rest of the code
 * sees only this interface; stripe-http.ts is the one place that knows
 * Stripe's addresses and field names.
 */
export type StripePrice = { id: string; active: boolean; amount: number | null; currency: string; interval: string; intervalCount: number; taxBehavior: string };
export type StripeDiscount = { name: string; percentOff: number | null; amountOff: number | null; currency: string | null; duration: string; endsAt: Date | null };
/** One thing that is charged for, and how many of it. */
export type StripeItem = { id: string; priceId: string; quantity: number };
/** A change to one of them: without an id it is new, 'deleted' takes it away. */
export type StripeItemChange = { id?: string; price: string; quantity: number } | { id: string; deleted: true };
export type StripeSubscription = {
  id: string; customerId: string; status: string; createdAt: Date;
  items: StripeItem[];
  /** The first of them, which is the plan itself once seats.ts has put it there. */
  itemId: string | null; priceId: string | null; periodEnd: Date | null;
  /** When it is going to end, or ended. Null while it goes on. */
  endsAt: Date | null;
  pastDueSince: Date | null; latestInvoiceId: string | null; discounts: StripeDiscount[];
  /** The installation that made it, from its metadata. */
  installation: string | null;
};
export type StripeInvoiceLine = { text: string; amount: number; proration: boolean };
export type StripeInvoice = {
  id: string; number: string | null; status: string; currency: string; createdAt: Date; paidAt: Date | null; periodStart: Date | null; periodEnd: Date | null;
  subtotal: number; discount: number; tax: number; total: number; due: number; paid: number; remaining: number;
  lines: StripeInvoiceLine[]; moreLines: boolean;
  /** Stripe's page to pay or read it, and the PDF. Both open without signing in, so only the payer is given them. */
  pageUrl: string | null; pdfUrl: string | null; receiptNumber: string | null; attempts: number; nextAttemptAt: Date | null; reason: string | null;
};
export type StripeDetails = { name: string | null; email: string | null; address: string[]; taxIds: { type: string; value: string; status: string | null }[]; exempt: string };
export type StripePreview = { dueNow: number; currency: string; lines: StripeInvoiceLine[]; tax: number; discount: number; /** Credit left over, used up by later invoices. */ credit: number };
export type PortalTask = "payment_method_update" | "customer_update" | null;

export interface Stripe {
  price(id: string): Promise<StripePrice>;
  createCustomer(input: { email: string; installation: string; key: string }): Promise<string>;
  customerDetails(customerId: string): Promise<StripeDetails>;
  startCheckout(input: { customerId: string; items: { price: string; quantity: number }[]; trialDays?: number | null; promotionId?: string | null; successUrl: string; cancelUrl: string; installation: string; automaticTax: boolean; key: string }): Promise<{ id: string; url: string }>;
  /** Makes a started purchase impossible to finish. False when it had been finished already. */
  expireCheckout(checkoutId: string): Promise<boolean>;
  checkoutSubscription(checkoutId: string): Promise<string | null>;
  portal(input: { customerId: string; returnUrl: string; task: PortalTask }): Promise<string>;
  /** Every subscription of a customer, ended ones included. */
  subscriptions(customerId: string): Promise<StripeSubscription[]>;
  /** Null when Stripe does not know it. */
  subscription(id: string): Promise<StripeSubscription | null>;
  previewChange(input: { subscription: StripeSubscription; items: StripeItemChange[]; at: Date }): Promise<StripePreview>;
  changeItems(input: { subscription: StripeSubscription; items: StripeItemChange[]; at: Date; key: string }): Promise<void>;
  /** More or fewer of what is paid for already. The difference for the rest of the period is on the next invoice. */
  countItems(id: string, items: StripeItemChange[]): Promise<void>;
  /** true: ends with the paid period. false: goes on. */
  endWithPeriod(id: string, end: boolean): Promise<void>;
  /** Ends now. Open invoices are not collected any more. Fine when it has ended already. */
  endNow(id: string): Promise<void>;
  invoices(customerId: string, limit: number, after?: string): Promise<{ invoices: StripeInvoice[]; more: boolean }>;
  /** Null when there is none with this id for this customer. */
  invoice(customerId: string, invoiceId: string): Promise<StripeInvoice | null>;
  promotion(code: string): Promise<{ id: string; customerId: string | null; discount: StripeDiscount } | null>;
  applyPromotion(subscriptionId: string, promotionId: string): Promise<void>;
}

/** `unavailable`: Stripe could not be reached or is not well; trying again may work. `refused`: it answered no. */
export class StripeProblem extends Error {
  constructor(public kind: "unavailable" | "refused", message: string, public code: string | null = null, public status: number | null = null) {
    super(message);
    this.name = "StripeProblem";
  }
}

export const stripeFor = (access: StripeAccess): Stripe => stripeHttp({ secretKey: access.secretKey, base: access.apiBase });
