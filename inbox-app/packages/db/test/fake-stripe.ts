import { createHmac } from "node:crypto";

/**
 * A stand-in for Stripe that answers the same HTTP requests, for tests and for
 * trying the screens without an account (scripts/fake-stripe.ts). It keeps
 * just enough of Stripe's behaviour, taken from its documentation: idempotency
 * keys, prorated changes, cancelling now or with the period, codes, invoices.
 * The amounts are made up for the tests and appear nowhere in the app.
 */
type Raw = Record<string, any>;
const DAY = 86_400;
const MONTH = 30 * DAY;

/** a[b][0][c]=d back into objects, the way Stripe reads a form. */
export function readForm(text: string): Raw {
  const out: Raw = {};
  for (const [name, value] of new URLSearchParams(text)) {
    const path = name.replace(/\]/g, "").split("[");
    let at = out;
    path.forEach((part, index) => {
      if (index === path.length - 1) at[part] = value;
      else at = at[part] ??= {};
    });
  }
  return out;
}

export class FakeStripe {
  now = Math.floor(Date.now() / 1000);
  /** Every request fails to connect while this is set. */
  down = false;
  /** The next payment is refused, as by a bank. */
  cardWorks = true;
  requests: { method: string; path: string; body: Raw; key: string | null; version: string | null }[] = [];
  /** What Stripe would deliver to the webhook, oldest first. */
  events: Raw[] = [];
  customers = new Map<string, Raw>();
  subscriptions = new Map<string, Raw>();
  sessions = new Map<string, Raw>();
  invoices = new Map<string, Raw>();
  codes = new Map<string, Raw>();
  /** Runs before each answer. */
  hook: ((method: string, path: string) => Promise<void> | void) | null = null;
  private saved = new Map<string, { body: string; answer: Raw }>();
  private made = 0;
  constructor(public prices: Record<string, { amount: number; currency?: string; interval?: string; active?: boolean }>, public pageBase = "https://pay.example") {}

  private id = (prefix: string) => `${prefix}_fake${++this.made}`;
  calls = (method: string, path: RegExp) => this.requests.filter((request) => request.method === method && path.test(request.path));

  /** Give this to stripeHttp in place of fetch. */
  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/v1/, "");
    const text = method === "POST" ? String(init?.body ?? "") : url.search.slice(1);
    await this.hook?.(method, path);
    if (this.down) throw new TypeError("fetch failed");
    const headers = new Headers(init?.headers);
    const key = headers.get("idempotency-key");
    this.requests.push({ method, path, body: readForm(text), key, version: headers.get("stripe-version") });
    const held = key ? this.saved.get(key) : undefined;
    if (held) return held.body === text ? Response.json(held.answer) : this.no(400, "idempotency_error");
    const answer = this.answer(method, path, readForm(text));
    if (answer instanceof Response) return answer;
    if (key) this.saved.set(key, { body: text, answer });
    return Response.json(answer);
  };

  private no = (status: number, code: string) => Response.json({ error: { code, message: `Refused: ${code}` } }, { status });
  private emit(type: string, object: Raw) {
    this.events.push({ id: this.id("evt"), object: "event", type, created: this.now, data: { object: structuredClone(object) } });
  }

  private priceOf(id: string): Raw | null {
    const price = this.prices[id];
    return price ? { id, object: "price", active: price.active !== false, unit_amount: price.amount, currency: price.currency ?? "eur", tax_behavior: "exclusive", recurring: { interval: price.interval ?? "month", interval_count: 1 } } : null;
  }
  addCode(code: string, coupon: Raw, extra: Raw = {}) {
    this.codes.set(code.toLowerCase(), { id: this.id("promo"), object: "promotion_code", code, active: true, customer: null, promotion: { type: "coupon", coupon: { id: this.id("coupon"), valid: true, duration: "forever", percent_off: null, amount_off: null, currency: null, ...coupon } }, ...extra });
  }

  private invoiceFor(subscription: Raw, lines: Raw[], reason: string): Raw {
    const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
    const off = subscription.discounts[0]?.source.coupon.percent_off ?? 0;
    const discount = subtotal > 0 ? Math.round((subtotal * off) / 100) : 0;
    const total = subtotal - discount;
    const due = Math.max(0, total);
    const id = this.id("in");
    return {
      id, object: "invoice", customer: subscription.customer, currency: "eur", created: this.now, billing_reason: reason, number: `TEST-${String(this.made).padStart(4, "0")}`, status: "open",
      subtotal, total, amount_due: due, amount_paid: 0, amount_remaining: due, total_discount_amounts: discount ? [{ amount: discount }] : [], total_taxes: [], attempt_count: 0, next_payment_attempt: null,
      lines: { data: lines.map((line) => ({ description: line.text, amount: line.amount, period: { start: this.now, end: subscription.items.data[0].current_period_end }, parent: { subscription_item_details: { proration: line.proration ?? false } } })), has_more: false },
      parent: { type: "subscription_details", subscription_details: { subscription: subscription.id } }, receipt_number: null,
      hosted_invoice_url: `https://pay.example/invoice/${id}`, invoice_pdf: `https://pay.example/invoice/${id}/pdf`, status_transitions: { finalized_at: this.now, paid_at: null },
    };
  }
  private settle(invoice: Raw) {
    Object.assign(invoice, { status: "paid", amount_paid: invoice.amount_due, amount_remaining: 0, attempt_count: 1, next_payment_attempt: null, receipt_number: `R-${invoice.number}` });
    invoice.status_transitions.paid_at = this.now;
    this.emit("invoice.paid", invoice);
  }

  // ---- what people do on Stripe's pages, and what time does -----------------

  /** Somebody finishes paying on the checkout page. */
  pay(sessionId: string): Raw {
    const session = this.sessions.get(sessionId)!;
    if (session.status !== "open") throw new Error("This page has expired");
    const promo = session.discounts?.[0]?.promotion_code;
    const code = [...this.codes.values()].find((entry) => entry.id === promo);
    const trial = Number(session.subscription_data?.trial_period_days ?? 0) * DAY;
    const end = this.now + (trial || MONTH);
    const wanted = Object.values(session.line_items) as Raw[];
    const subscription: Raw = {
      id: this.id("sub"), object: "subscription", customer: session.customer, status: trial ? "trialing" : "active", created: this.now, metadata: session.subscription_data?.metadata ?? {}, cancel_at: null, cancel_at_period_end: false, canceled_at: null, ended_at: null,
      items: { data: wanted.map((item) => ({ id: this.id("si"), price: this.priceOf(item.price), quantity: Number(item.quantity ?? 1), current_period_start: this.now, current_period_end: end })) }, discounts: code ? [{ id: this.id("di"), source: code.promotion, end: null }] : [], latest_invoice: null,
    };
    this.subscriptions.set(subscription.id, subscription);
    const invoice = this.invoiceFor(subscription, [{ text: "Subscription", amount: trial ? 0 : this.charge(subscription) }], "subscription_create");
    this.invoices.set(invoice.id, invoice);
    subscription.latest_invoice = invoice.id;
    Object.assign(session, { status: "complete", subscription: subscription.id });
    this.emit("customer.subscription.created", subscription);
    this.settle(invoice);
    this.emit("checkout.session.completed", session);
    return subscription;
  }
  private charge = (subscription: Raw): number => subscription.items.data.reduce((sum: number, item: Raw) => sum + item.price.unit_amount * item.quantity, 0);
  /** The period is over: a new invoice, paid or not, or the planned ending. */
  renew(subscriptionId: string) {
    const subscription = this.subscriptions.get(subscriptionId)!;
    const item = subscription.items.data[0];
    this.now = Math.max(this.now, item.current_period_end);
    if (subscription.cancel_at_period_end) return this.end(subscription);
    const from = item.current_period_end;
    for (const each of subscription.items.data) Object.assign(each, { current_period_start: from, current_period_end: from + MONTH });
    if (subscription.status === "trialing") subscription.status = "active";
    const invoice = this.invoiceFor(subscription, [{ text: "Subscription", amount: this.charge(subscription) }], "subscription_cycle");
    this.invoices.set(invoice.id, invoice);
    subscription.latest_invoice = invoice.id;
    if (this.cardWorks) this.settle(invoice);
    else {
      Object.assign(invoice, { attempt_count: 1, next_payment_attempt: this.now + 3 * DAY });
      subscription.status = "past_due";
      this.emit("invoice.payment_failed", invoice);
    }
    this.emit("customer.subscription.updated", subscription);
  }
  /** The open invoice is paid after all. */
  payOpen(subscriptionId: string) {
    const subscription = this.subscriptions.get(subscriptionId)!;
    this.settle(this.invoices.get(subscription.latest_invoice)!);
    subscription.status = "active";
    this.emit("customer.subscription.updated", subscription);
  }
  private end(subscription: Raw) {
    Object.assign(subscription, { status: "canceled", canceled_at: this.now, ended_at: this.now });
    const open = this.invoices.get(subscription.latest_invoice);
    if (open?.status === "open") open.next_payment_attempt = null;
    this.emit("customer.subscription.deleted", subscription);
  }
  sign(body: string, secret: string, at = Math.floor(Date.now() / 1000)): string {
    return `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
  }

  // ---- the HTTP side ----------------------------------------------------------

  private shown(subscription: Raw): Raw {
    return { ...subscription, latest_invoice: this.invoices.get(subscription.latest_invoice) ?? null };
  }
  /** The items after a change: known by id, added without one, gone with "deleted". */
  private itemsAfter(subscription: Raw, body: Raw): Raw[] | null {
    const items = subscription.items.data.map((item: Raw) => ({ ...item }));
    for (const change of Object.values(body.items) as Raw[]) {
      const at = items.findIndex((item: Raw) => item.id === change.id);
      if (change.deleted === "true") { items.splice(at, 1); continue; }
      const price = this.priceOf(change.price);
      if (!price || (change.id && at < 0)) return null;
      const next = { ...(at < 0 ? { ...items[0], id: this.id("si") } : items[at]), price, quantity: Number(change.quantity ?? 1) };
      if (at < 0) items.push(next); else items[at] = next;
    }
    return items;
  }
  private change(subscription: Raw, body: Raw): { invoice: Raw; items: Raw[] } | null {
    const items = this.itemsAfter(subscription, body);
    if (!items) return null;
    const item = subscription.items.data[0];
    const left = (item.current_period_end - Number(body.proration_date)) / (item.current_period_end - item.current_period_start);
    const lines = [{ text: "Unused time on the earlier plan", amount: -Math.round(this.charge(subscription) * left), proration: true }, { text: "Remaining time on the new plan", amount: Math.round(this.charge({ items: { data: items } }) * left), proration: true }];
    return { items, invoice: this.invoiceFor(subscription, lines, "subscription_update") };
  }

  private answer(method: string, path: string, body: Raw): Raw | Response {
    const [, kind, id, more] = path.split("/");
    const missing = () => this.no(404, "resource_missing");
    if (kind === "prices") return this.priceOf(id!) ?? missing();
    if (kind === "customers" && method === "POST") {
      const customer = { id: this.id("cus"), object: "customer", email: body.email, name: null, address: null, tax_exempt: "none", tax_ids: { data: [] }, metadata: body.metadata ?? {} };
      this.customers.set(customer.id, customer);
      return customer;
    }
    if (kind === "customers") return this.customers.get(id!) ?? missing();
    if (kind === "checkout" && !more) {
      if (!this.customers.has(body.customer) || (Object.values(body.line_items) as Raw[]).some((item) => !this.priceOf(item.price))) return missing();
      const sessionId = this.id("cs");
      const session = { ...body, id: sessionId, object: "checkout.session", status: "open", subscription: null, url: `${this.pageBase}/pay/${sessionId}` };
      this.sessions.set(sessionId, session);
      return session;
    }
    if (kind === "checkout") {
      const session = this.sessions.get(more!);
      if (!session) return missing();
      if (method === "GET") return session;
      if (session.status !== "open") return this.no(400, "resource_invalid_state");
      session.status = "expired";
      return session;
    }
    if (kind === "billing_portal") return this.customers.has(body.customer) ? { id: this.id("bps"), url: `${this.pageBase}/portal/${body.customer}?task=${body.flow_data?.type ?? "home"}&back=${encodeURIComponent(body.return_url)}` } : missing();
    if (kind === "promotion_codes") {
      const found = this.codes.get(String(body.code).toLowerCase());
      return { data: found?.active ? [found] : [], has_more: false };
    }
    if (kind === "invoices" && id === "create_preview") {
      const subscription = this.subscriptions.get(body.subscription);
      return (subscription && this.change(subscription, body.subscription_details)?.invoice) || missing();
    }
    if (kind === "invoices" && id) return this.invoices.get(id) ?? missing();
    if (kind === "invoices") {
      const all = [...this.invoices.values()].filter((invoice) => invoice.customer === body.customer).reverse();
      const from = body.starting_after ? all.findIndex((invoice) => invoice.id === body.starting_after) + 1 : 0;
      return { data: all.slice(from, from + Number(body.limit)), has_more: all.length > from + Number(body.limit) };
    }
    if (kind !== "subscriptions") return missing();
    if (!id) return { data: [...this.subscriptions.values()].filter((entry) => entry.customer === body.customer).reverse().map((entry) => this.shown(entry)), has_more: false };
    const subscription = this.subscriptions.get(id);
    if (!subscription) return missing();
    if (method === "GET") return structuredClone(this.shown(subscription));
    if (subscription.status === "canceled") return missing();
    if (method === "DELETE") this.end(subscription);
    else {
      if (body.items && body.proration_behavior === "create_prorations") {
        const items = this.itemsAfter(subscription, body);
        if (!items) return missing();
        subscription.items.data = items; // what it costs for the rest of the period is on the next invoice
      } else if (body.items) {
        const changed = this.change(subscription, body);
        if (!changed) return missing();
        if (!this.cardWorks && changed.invoice.amount_due > 0) return this.no(402, "card_declined");
        this.invoices.set(changed.invoice.id, changed.invoice);
        this.settle(changed.invoice);
        subscription.items.data = changed.items;
        subscription.latest_invoice = changed.invoice.id;
      }
      if (body.cancel_at_period_end) subscription.cancel_at_period_end = body.cancel_at_period_end === "true";
      if (body.discounts) subscription.discounts = [{ id: this.id("di"), source: [...this.codes.values()].find((entry) => entry.id === body.discounts[0].promotion_code)!.promotion, end: null }];
      this.emit("customer.subscription.updated", subscription);
    }
    return structuredClone(this.shown(subscription));
  }
}
