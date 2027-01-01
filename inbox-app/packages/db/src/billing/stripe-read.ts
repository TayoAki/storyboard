import type { StripeDiscount, StripeInvoice, StripeSubscription } from "./stripe";

/** Stripe's answers, turned into the shapes of stripe.ts. Field names as in the version stripe-http.ts pins. */
type Raw = Record<string, any>;
const time = (value: unknown): Date | null => (typeof value === "number" ? new Date(value * 1000) : null);
const idOf = (value: unknown): string | null => (typeof value === "string" ? value : ((value as Raw | null)?.id ?? null));
const sum = (rows: unknown): number => (Array.isArray(rows) ? rows.reduce((total: number, row: Raw) => total + Number(row.amount ?? 0), 0) : 0);

/** Null when only the discount's id was sent, not what it is. */
export function discountOf(raw: unknown): StripeDiscount | null {
  const coupon = (raw as Raw | null)?.source?.coupon as Raw | undefined;
  if (!coupon || typeof coupon !== "object") return null;
  return { name: coupon.name ?? coupon.id, percentOff: coupon.percent_off ?? null, amountOff: coupon.amount_off ?? null, currency: coupon.currency ?? null, duration: coupon.duration, endsAt: time((raw as Raw).end) };
}

export function subscriptionOf(raw: Raw): StripeSubscription {
  const item = raw.items?.data?.[0] as Raw | undefined;
  const items = ((raw.items?.data ?? []) as Raw[]).map((entry) => ({ id: String(entry.id), priceId: idOf(entry.price) ?? "", quantity: Number(entry.quantity ?? 1) }));
  const invoice = typeof raw.latest_invoice === "object" ? (raw.latest_invoice as Raw | null) : null;
  const periodEnd = time(item?.current_period_end); // on the item since 2025, no longer on the subscription
  return {
    id: raw.id, customerId: idOf(raw.customer) ?? "", status: raw.status, createdAt: time(raw.created) ?? new Date(0),
    items, itemId: item?.id ?? null, priceId: idOf(item?.price), periodEnd,
    endsAt: time(raw.ended_at) ?? time(raw.cancel_at) ?? (raw.cancel_at_period_end ? periodEnd : null),
    // Counted from the unpaid invoice itself, so it is the same whichever event made us look.
    pastDueSince: raw.status === "past_due" ? (time(invoice?.status_transitions?.finalized_at) ?? time(invoice?.created) ?? null) : null,
    latestInvoiceId: idOf(raw.latest_invoice),
    discounts: ((raw.discounts ?? []) as unknown[]).map(discountOf).filter((discount): discount is StripeDiscount => discount !== null),
    installation: raw.metadata?.installation ?? null,
  };
}

export function invoiceOf(raw: Raw): StripeInvoice {
  const lines = ((raw.lines?.data ?? []) as Raw[]).map((line) => ({
    text: String(line.description ?? "Subscription"), amount: Number(line.amount ?? 0),
    proration: line.parent?.subscription_item_details?.proration === true || line.parent?.invoice_item_details?.proration === true,
  }));
  const period = (raw.lines?.data?.[0]?.period ?? {}) as Raw;
  return {
    id: raw.id ?? "", number: raw.number ?? null, status: raw.status ?? "draft", currency: raw.currency, createdAt: time(raw.created) ?? new Date(0), paidAt: time(raw.status_transitions?.paid_at),
    periodStart: time(period.start), periodEnd: time(period.end),
    subtotal: raw.subtotal ?? 0, discount: sum(raw.total_discount_amounts), tax: sum(raw.total_taxes), total: raw.total ?? 0, due: raw.amount_due ?? 0, paid: raw.amount_paid ?? 0, remaining: raw.amount_remaining ?? 0,
    lines, moreLines: raw.lines?.has_more === true, pageUrl: stripeLink(raw.hosted_invoice_url), pdfUrl: stripeLink(raw.invoice_pdf), receiptNumber: raw.receipt_number ?? null,
    attempts: raw.attempt_count ?? 0, nextAttemptAt: time(raw.next_payment_attempt), reason: raw.billing_reason ?? null,
  };
}

/** Only a web address is ever put into a link. */
const stripeLink = (value: unknown): string | null => (typeof value === "string" && /^https:\/\//.test(value) ? value : null);
