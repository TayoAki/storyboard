import { StripeProblem, type Stripe, type StripeDiscount, type StripeInvoice, type StripeSubscription } from "./stripe";
import { discountOf, invoiceOf, subscriptionOf } from "./stripe-read";

/**
 * Stripe over its public HTTP interface, written against this version of it
 * (docs.stripe.com/api). The version is sent with every request, so an upgrade
 * in Stripe's dashboard cannot change what the answers look like. Written from
 * the documentation and tested against a stand-in; never run against Stripe.
 */
export const STRIPE_VERSION = "2026-12-16.endive";
const TIMEOUT_MS = 15_000;
/** Stripe's own ids are all this shape. Anything else never becomes part of an address. */
const ID = /^[A-Za-z0-9_]{3,255}$/;

type Fields = { [key: string]: string | number | boolean | null | undefined | Fields | Fields[] };

/** a[b][0][c]=d, the way Stripe reads nested fields. Empty ones are left out. */
export function formFields(fields: Fields, prefix = "", into = new URLSearchParams()): URLSearchParams {
  for (const [key, value] of Object.entries(fields)) {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((entry, index) => formFields(entry, `${name}[${index}]`, into));
    else if (typeof value === "object") formFields(value, name, into);
    else into.append(name, String(value));
  }
  return into;
}

type Raw = Record<string, any>;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);
const SUBSCRIPTION_PARTS = ["latest_invoice", "discounts.source.coupon"];
const expand = (parts: string[], prefix = "") => Object.fromEntries(parts.map((part, index) => [`expand[${index}]`, `${prefix}${part}`]));

export function stripeHttp(options: { secretKey: string; base: string; fetcher?: typeof fetch }): Stripe {
  async function ask(method: "GET" | "POST" | "DELETE", path: string, fields: Fields = {}, key?: string): Promise<Raw> {
    const form = formFields(fields).toString();
    let response: Response;
    try {
      response = await (options.fetcher ?? fetch)(`${options.base}/v1${path}${method !== "POST" && form ? `?${form}` : ""}`, {
        method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
        headers: {
          authorization: `Bearer ${options.secretKey}`, "stripe-version": STRIPE_VERSION,
          ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(key ? { "idempotency-key": key } : {}),
        },
        ...(method === "POST" ? { body: form } : {}),
      });
    } catch {
      throw new StripeProblem("unavailable", "Stripe could not be reached.");
    }
    const answer = (await response.json().catch(() => null)) as Raw | null;
    if (response.ok && answer) return answer;
    const error = (answer?.error ?? {}) as Raw;
    // 409: another request with the same key is still running. 401 and 403 are about our own key, which no visitor can mend.
    const ours = [401, 403].includes(response.status);
    if (ours) console.error(`[billing] Stripe refused this server's key (${response.status})`);
    const later = response.status >= 500 || response.status === 429 || response.status === 409 || ours || response.ok;
    throw new StripeProblem(later ? "unavailable" : "refused", later ? "Stripe could not answer just now." : String(error.message ?? "Stripe refused the request.").slice(0, 300), error.code ?? null, response.status);
  }
  const id = (value: string): string => {
    if (!ID.test(value)) throw new StripeProblem("refused", "That is not an id of Stripe.", "resource_missing", 404);
    return value;
  };
  const orNull = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof StripeProblem && error.status === 404) return null;
      throw error;
    }
  };
  const readSubscription = async (subscriptionId: string): Promise<StripeSubscription | null> =>
    orNull(async () => subscriptionOf(await ask("GET", `/subscriptions/${id(subscriptionId)}`, expand(SUBSCRIPTION_PARTS))));

  return {
    async price(priceId) {
      const raw = await ask("GET", `/prices/${id(priceId)}`);
      if (!raw.recurring) throw new StripeProblem("refused", "This price at Stripe is not for a subscription.", "price_not_recurring");
      return { id: raw.id, active: raw.active === true, amount: raw.unit_amount ?? null, currency: raw.currency, interval: raw.recurring.interval, intervalCount: raw.recurring.interval_count, taxBehavior: raw.tax_behavior ?? "unspecified" };
    },
    async createCustomer({ email, installation, key }) {
      return (await ask("POST", "/customers", { email, metadata: { installation } }, key)).id;
    },
    async customerDetails(customerId) {
      const raw = await ask("GET", `/customers/${id(customerId)}`, expand(["tax_ids"]));
      const a = (raw.address ?? {}) as Raw;
      return {
        name: raw.name ?? null, email: raw.email ?? null, exempt: raw.tax_exempt ?? "none",
        address: [a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(" "), a.state, a.country].filter((line): line is string => typeof line === "string" && line !== ""),
        taxIds: ((raw.tax_ids?.data ?? []) as Raw[]).map((entry) => ({ type: entry.type, value: entry.value, status: entry.verification?.status ?? null })),
      };
    },
    async startCheckout(input) {
      const raw = await ask("POST", "/checkout/sessions", {
        mode: "subscription", customer: input.customerId, line_items: input.items, success_url: input.successUrl, cancel_url: input.cancelUrl,
        // Stripe takes either a discount that is set or the field to type one in, not both.
        ...(input.promotionId ? { discounts: [{ promotion_code: input.promotionId }] } : { allow_promotion_codes: true }),
        billing_address_collection: "required", tax_id_collection: { enabled: true }, customer_update: { name: "auto", address: "auto" },
        ...(input.automaticTax ? { automatic_tax: { enabled: true } } : {}),
        subscription_data: { metadata: { installation: input.installation }, ...(input.trialDays ? { trial_period_days: input.trialDays } : {}) }, metadata: { installation: input.installation },
      }, input.key);
      if (typeof raw.url !== "string") throw new StripeProblem("unavailable", "Stripe gave no address to pay at.");
      return { id: raw.id, url: raw.url };
    },
    async expireCheckout(checkoutId) {
      try {
        await ask("POST", `/checkout/sessions/${id(checkoutId)}/expire`);
        return true;
      } catch (error) {
        // Only an open one can be expired: it had expired by itself, or was paid. The caller asks which.
        if (error instanceof StripeProblem && error.kind === "refused") return false;
        throw error;
      }
    },
    async checkoutSubscription(checkoutId) {
      const raw = await orNull(() => ask("GET", `/checkout/sessions/${id(checkoutId)}`));
      const subscription = raw?.subscription;
      return typeof subscription === "string" ? subscription : subscription?.id ?? null;
    },
    async portal({ customerId, returnUrl, task }) {
      const flow = task ? { flow_data: { type: task, after_completion: { type: "redirect", redirect: { return_url: returnUrl } } } } : {};
      return (await ask("POST", "/billing_portal/sessions", { customer: customerId, return_url: returnUrl, ...flow })).url;
    },
    async subscriptions(customerId) {
      const found: StripeSubscription[] = [];
      for (let after: string | undefined; ; ) {
        const page = await ask("GET", "/subscriptions", { customer: customerId, status: "all", limit: 100, starting_after: after, ...expand(SUBSCRIPTION_PARTS, "data.") });
        found.push(...(page.data as Raw[]).map(subscriptionOf));
        if (!page.has_more || !page.data.length) return found;
        after = page.data.at(-1).id;
      }
    },
    subscription: readSubscription,
    async previewChange({ subscription, items, at }) {
      const raw = await ask("POST", "/invoices/create_preview", {
        customer: subscription.customerId, subscription: subscription.id,
        subscription_details: { items, proration_behavior: "always_invoice", proration_date: seconds(at) },
      });
      const invoice = invoiceOf(raw);
      return { dueNow: invoice.due, currency: invoice.currency, lines: invoice.lines, tax: invoice.tax, discount: invoice.discount, credit: Math.max(0, -invoice.total) };
    },
    async changeItems({ subscription, items, at, key }) {
      await ask("POST", `/subscriptions/${id(subscription.id)}`, {
        items, proration_behavior: "always_invoice", proration_date: seconds(at),
        // The plan changes only if the payment works; otherwise everything stays as it is.
        payment_behavior: "error_if_incomplete",
      }, key);
    },
    async countItems(subscriptionId, items) {
      await ask("POST", `/subscriptions/${id(subscriptionId)}`, { items, proration_behavior: "create_prorations" });
    },
    async endWithPeriod(subscriptionId, end) {
      await ask("POST", `/subscriptions/${id(subscriptionId)}`, { cancel_at_period_end: end });
    },
    async endNow(subscriptionId) {
      try {
        await ask("DELETE", `/subscriptions/${id(subscriptionId)}`);
      } catch (error) {
        if (!(error instanceof StripeProblem) || error.kind !== "refused") throw error;
        const now = await readSubscription(subscriptionId);
        if (now && !["canceled", "incomplete_expired"].includes(now.status)) throw error;
      }
    },
    async invoices(customerId, limit, after) {
      const page = await ask("GET", "/invoices", { customer: customerId, limit, starting_after: after ? id(after) : undefined });
      return { invoices: (page.data as Raw[]).map(invoiceOf).filter((invoice) => invoice.status !== "draft"), more: page.has_more === true };
    },
    async invoice(customerId, invoiceId) {
      const raw = await orNull(() => ask("GET", `/invoices/${id(invoiceId)}`));
      const owner = typeof raw?.customer === "string" ? raw.customer : raw?.customer?.id;
      return raw && owner === customerId && raw.status !== "draft" ? invoiceOf(raw) : null;
    },
    async promotion(code) {
      const page = await ask("GET", "/promotion_codes", { code, active: true, limit: 1, ...expand(["data.promotion.coupon"]) });
      const raw = (page.data as Raw[])[0];
      if (!raw || typeof raw.promotion?.coupon !== "object" || !raw.promotion.coupon?.valid) return null;
      return { id: raw.id, customerId: typeof raw.customer === "string" ? raw.customer : raw.customer?.id ?? null, discount: discountOf({ source: raw.promotion, end: null }) as StripeDiscount };
    },
    async applyPromotion(subscriptionId, promotionId) {
      await ask("POST", `/subscriptions/${id(subscriptionId)}`, { discounts: [{ promotion_code: promotionId }] });
    },
  };
}

export type { StripeInvoice };
