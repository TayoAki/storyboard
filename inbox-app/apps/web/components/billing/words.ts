import { moneyText } from "@app/core";
import type { BillingEventKind, StripeDiscount, StripeInvoice } from "@app/db";
import type { IconName, Tone } from "@/components/ui";

/** Words of the billing screens. Plain data in, plain words out. */
export const INVOICE_STATUS: Record<string, { label: string; tone: Tone }> = {
  paid: { label: "Paid", tone: "good" }, open: { label: "Not paid yet", tone: "warn" }, void: { label: "Cancelled", tone: "neutral" }, uncollectible: { label: "Not collected", tone: "neutral" }, draft: { label: "Being prepared", tone: "neutral" },
};
export const invoiceStatus = (status: string) => INVOICE_STATUS[status] ?? { label: status, tone: "neutral" as Tone };

const REASON: Record<string, string> = { subscription_create: "First payment", subscription_cycle: "Renewal", subscription_update: "Change of plan" };
export const invoiceReason = (invoice: Pick<StripeInvoice, "reason">) => REASON[invoice.reason ?? ""] ?? "Invoice";

const day = (value: Date) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(value);
export function discountText(discount: StripeDiscount): string {
  const off = discount.percentOff !== null ? `${discount.percentOff}% off` : discount.amountOff !== null && discount.currency ? `${moneyText(discount.amountOff, discount.currency)} off` : "A discount";
  const time = discount.endsAt ? ` until ${day(discount.endsAt)}` : discount.duration === "forever" ? ", for as long as the plan runs" : discount.duration === "once" ? ", once" : "";
  return `${off}${time}`;
}

const many = (n: number, one: string, more: string) => `${n.toLocaleString("en")} ${n === 1 ? one : more}`;
/** What a plan paid per person is charged for. */
export const chargedText = (seats: { people: number; extraMailboxes: number }) => [many(seats.people, "person", "people"), ...(seats.extraMailboxes ? [many(seats.extraMailboxes, "extra mailbox", "extra mailboxes")] : [])].join(" and ");

const when = (value: unknown) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? day(new Date(value)) : null);
const WHY: Record<string, string> = { handed_over: "The company was handed over, and whoever paid does not go on paying for it.", left: "Whoever paid is not in the company any more.", closing: "Whoever paid is closing their account." };

export function historyWords(kind: BillingEventKind, planName: string | null, detail: Record<string, unknown>): { title: string; detail?: string; tone: Tone; icon: IconName } {
  const plan = planName ?? "The plan";
  const ends = when(detail.endsAt);
  switch (kind) {
    case "started": return { title: `${plan} started`, tone: "good", icon: "star" };
    case "changed": return { title: `Changed to ${plan}`, detail: typeof detail.from === "string" ? `From ${detail.from}.` : undefined, tone: "info", icon: "refresh" };
    case "cancelled": return { title: `${plan} was cancelled`, detail: ends ? `It can be used until ${ends}.` : "It ended at once.", tone: "warn", icon: "x-circle" };
    case "ending": return { title: `${plan} is going to end`, detail: [WHY[String(detail.why)] ?? "It was cancelled at Stripe.", ends && `It can be used until ${ends}.`].filter(Boolean).join(" "), tone: "warn", icon: "clock" };
    case "resumed": return { title: `${plan} goes on`, detail: "The cancellation was taken back.", tone: "good", icon: "check" };
    case "ended": return { title: `${plan} ended`, tone: "neutral", icon: "x-circle" };
    case "payment_failed": return { title: "A payment did not go through", detail: "Stripe tries again by itself.", tone: "bad", icon: "alert" };
    case "payment_fixed": return { title: "The open payment was settled", tone: "good", icon: "check-circle" };
    case "discount_added": return { title: "A discount code was used", detail: typeof detail.discount === "string" ? detail.discount : undefined, tone: "info", icon: "tag" };
    case "duplicate_ended": return { title: `A second purchase was ended: ${plan}`, detail: "Two people had bought a plan at the same time. The earlier one stays. Ask whoever runs this app about the payment that is not needed.", tone: "warn", icon: "copy" };
  }
}
