import {
  applyDiscountCode, billingHistory, billingSetup, cancelPlan, changePlan, currentDiscounts, getBillingInvoice, listBillingInvoices, liveSubscription, mailboxPlan, openPortal, previewPlanChange, processBillingEvent, readBillingEvent, receiveBillingEvent, resumePlan, runUntilEmpty, startCheckout, syncBilling, type BillingContext, type BillingSetup, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { billingEnv, buy, clientOf, contextFor, deliverEvents, newFake, ORIGIN } from "../../../packages/db/test/billing-world";
import type { FakeStripe } from "../../../packages/db/test/fake-stripe";
import { setStripe } from "../src/features/billing";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

let db: Db;
let fake: FakeStripe;
let me: BillingContext;
const setup = billingSetup(billingEnv()) as Extract<BillingSetup, { on: true }>;
beforeAll(async () => { db = await setupDb(); Object.assign(process.env, billingEnv()); });
beforeEach(async () => {
  await reset(db);
  await db.query("delete from billing_events");
  await db.query("delete from billing_endings");
  await db.query("delete from jobs");
  fake = newFake();
  setStripe(() => clientOf(fake));
  me = await contextFor(db, fake, "user_test", ACCOUNT);
});
afterAll(async () => { setStripe(null); for (const key of Object.keys(billingEnv())) delete process.env[key]; await db.close(); });

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
const plan = async (now?: Date) => { const held = await mailboxPlan(db, ACCOUNT, setup, now); return [held.plan.id, held.standing]; };
const kinds = async () => (await billingHistory(db, me.actor.companyId)).entries.map((entry) => entry.kind).reverse();

describe("buying", () => {
  it("starts the plan when Stripe says it was paid, not before", async () => {
    expect(await plan()).toEqual(["free", null]);
    const started = await startCheckout(me, { planId: "small" });
    expect(started).toMatchObject({ ok: true, url: expect.stringContaining("/pay/") });
    expect(fake.calls("POST", /checkout\/sessions$/)[0]!.body).toMatchObject({ mode: "subscription", line_items: { 0: { price: "price_small", quantity: "1" } }, success_url: `${ORIGIN}/billing/return`, tax_id_collection: { enabled: "true" }, allow_promotion_codes: "true" });
    expect(await plan()).toEqual(["free", null]);
    fake.pay([...fake.sessions.keys()][0]!);
    await deliverEvents(db, fake);
    await drain();
    expect(await plan()).toEqual(["small", "paid"]);
    expect(await kinds()).toEqual(["started"]);
    expect(await startCheckout(me, { planId: "big" })).toMatchObject({ ok: false, code: "conflict" });
  });

  it("leaves only the newest purchase open, and finds one that was paid without telling", async () => {
    await startCheckout(me, { planId: "small" });
    await startCheckout(me, { planId: "small" });
    const [first, second] = [...fake.sessions.values()];
    expect([first!.status, second!.status]).toEqual(["expired", "open"]);
    fake.pay(second!.id);
    expect(await startCheckout(me, { planId: "big" })).toMatchObject({ ok: false, code: "conflict", error: expect.stringContaining("just been finished") });
    expect(await plan()).toEqual(["small", "paid"]);
  });

  it("refuses a plan that is not sold, a wrong code and a price that was withdrawn; nothing is started", async () => {
    expect(await startCheckout(me, { planId: "free" })).toMatchObject({ code: "not_found" });
    expect(await startCheckout(me, { planId: "small", code: "NOPE" })).toMatchObject({ code: "invalid" });
    fake.addCode("THEIRS", { percent_off: 50 }, { customer: "cus_somebody" });
    expect(await startCheckout(me, { planId: "small", code: "THEIRS" })).toMatchObject({ code: "invalid" });
    fake.prices.price_small!.active = false;
    expect(await startCheckout(me, { planId: "small" })).toMatchObject({ code: "conflict" });
    fake.down = true;
    expect(await startCheckout(me, { planId: "small" })).toMatchObject({ code: "unavailable" });
    expect(fake.sessions.size).toBe(0);
  });

  it("with a code sends it along, and an existing plan takes one too", async () => {
    fake.addCode("HALF", { percent_off: 50, name: "Half" });
    expect(await startCheckout(me, { planId: "small", code: " half " })).toMatchObject({ ok: true });
    const body = fake.calls("POST", /checkout\/sessions$/)[0]!.body;
    expect([body.discounts[0].promotion_code, body.allow_promotion_codes]).toEqual([expect.stringMatching(/^promo_/), undefined]);
    fake.pay([...fake.sessions.keys()][0]!);
    await deliverEvents(db, fake);
    await drain();
    expect(await currentDiscounts(me)).toMatchObject({ ok: true, discounts: [{ name: "Half", percentOff: 50 }] });
    fake.addCode("TENTH", { percent_off: 10, name: "Tenth" });
    expect(await applyDiscountCode(me, "TENTH")).toMatchObject({ ok: true, discount: { name: "Tenth" } });
    expect(await currentDiscounts(me)).toMatchObject({ discounts: [{ name: "Tenth" }] });
  });
});

describe("events from Stripe", () => {
  it("are each dealt with once, however often and however many at a time they arrive", async () => {
    await buy(me, fake);
    const event = readBillingEvent(JSON.stringify(fake.events[0]))!;
    const answers = await Promise.all(Array.from({ length: 6 }, () => receiveBillingEvent(db, event)));
    expect(answers.sort()).toEqual(["queued", "seen", "seen", "seen", "seen", "seen"]);
    await drain();
    const reads = fake.calls("GET", /^\/subscriptions$/).length;
    expect(await receiveBillingEvent(db, event)).toBe("seen");
    expect(await processBillingEvent(db, me.stripe, setup, { eventId: event.id })).toBe("seen");
    await drain();
    expect(fake.calls("GET", /^\/subscriptions$/).length).toBe(reads);
    expect(await db.query("select outcome, stripe_customer_id from billing_events")).toEqual([{ outcome: "synced", stripe_customer_id: null }]);
  });

  it("lead to the same state in any order, because Stripe is read again", async () => {
    const subscription = await buy(me, fake);
    fake.cardWorks = false;
    fake.renew(subscription.id);
    fake.cardWorks = true;
    fake.payOpen(subscription.id);
    await deliverEvents(db, fake, (events) => events.reverse());
    await drain();
    expect(await plan()).toEqual(["small", "paid"]);
    expect(await kinds()).toEqual(["started"]);
  });

  it("an old answer never overwrites a newer one when two are read at once", async () => {
    const subscription = await buy(me, fake);
    const [customer] = await db.query("select id from billing_customers");
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    fake.hook = async (method, path) => { if (method === "GET" && path === "/subscriptions" && ++reads === 1) await gate; };
    const first = syncBilling(db, me.stripe, setup, customer!.id);
    while (!reads) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = syncBilling(db, me.stripe, setup, customer!.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reads).toBe(1); // the second waits for its turn before it asks
    release();
    await first;
    fake.subscriptions.get(subscription.id)!.cancel_at_period_end = true;
    await second;
    await syncBilling(db, me.stripe, setup, customer!.id);
    expect((await liveSubscription(db, me.actor.companyId))!.endsAt).not.toBeNull();
  });

  it("wait and are tried again when Stripe cannot be read", async () => {
    await buy(me, fake);
    await deliverEvents(db, fake);
    let failures = 2;
    fake.hook = () => { fake.down = failures-- > 0; };
    await drain();
    expect(await plan()).toEqual(["small", "paid"]);
    expect(await db.query("select 1 from billing_events where processed_at is null")).toHaveLength(0);
  });

  it("that never arrive are made up for by a daily look at everybody who pays", async () => {
    const subscription = await buy(me, fake);
    await deliverEvents(db, fake);
    await drain();
    await me.stripe.endNow(subscription.id);
    fake.events = [];
    expect(await plan()).toEqual(["small", "paid"]);
    const due = () => db.query("update jobs set run_at = now() where type = 'billing-daily' and status = 'queued' returning id");
    expect(await due()).toHaveLength(1);
    await drain();
    expect(await plan()).toEqual(["free", null]);
  });

  it("about other things or other customers change nothing", async () => {
    expect(await receiveBillingEvent(db, { id: "evt_a", type: "payout.paid", createdAt: new Date(), customerId: null, subscriptionId: null, installation: null })).toBe("ignored");
    expect(await receiveBillingEvent(db, { id: "evt_b", type: "customer.subscription.created", createdAt: new Date(), customerId: "cus_elsewhere", subscriptionId: "sub_elsewhere", installation: "https://other.example" })).toBe("queued");
    await drain();
    expect(await db.query("select outcome from billing_events order by stripe_event_id")).toEqual([{ outcome: "ignored" }, { outcome: "unknown customer" }]);
    expect(await db.query("select 1 from billing_endings")).toHaveLength(0);
    for (const bad of ["", "null", "[]", "{}", '{"id":"evt_1"}', '{"id":"x","type":"a","created":1,"data":{"object":{}}}']) expect(readBillingEvent(bad)).toBeNull();
  });
});

describe("a payment that fails", () => {
  it("keeps the plan for the grace days, then falls back without ending anything, and recovers when paid", async () => {
    const subscription = await buy(me, fake);
    fake.cardWorks = false;
    fake.renew(subscription.id);
    await deliverEvents(db, fake);
    await drain();
    const failed = new Date(fake.now * 1000);
    const later = (days: number) => new Date(failed.getTime() + days * 86_400_000);
    expect([await plan(later(1)), await plan(later(13.9)), await plan(later(14.1))]).toEqual([["small", "grace"], ["small", "grace"], ["free", "ended"]]);
    expect(await previewPlanChange(me, "big")).toMatchObject({ ok: false, code: "conflict" });
    fake.payOpen(subscription.id);
    await deliverEvents(db, fake);
    await drain();
    expect(await plan(later(20))).toEqual(["small", "paid"]);
    expect(await kinds()).toEqual(["started", "payment_failed", "payment_fixed"]);
  });

  it("ends at once when it is cancelled then, so the open invoice is not collected any more", async () => {
    const subscription = await buy(me, fake);
    fake.cardWorks = false;
    fake.renew(subscription.id);
    await deliverEvents(db, fake);
    await drain();
    expect(await cancelPlan(me)).toEqual({ ok: true, endsAt: null });
    expect(fake.subscriptions.get(subscription.id)!.status).toBe("canceled");
    expect(await plan()).toEqual(["free", null]);
  });
});

describe("changing, cancelling and keeping", () => {
  beforeEach(async () => { await buy(me, fake); await deliverEvents(db, fake); await drain(); });

  it("shows the cost first and charges exactly that, once", async () => {
    const shown = await previewPlanChange(me, "big");
    if (!shown.ok) throw new Error(shown.error);
    expect(shown.preview).toMatchObject({ dueNow: 2000, currency: "eur" });
    expect(shown.preview.lines).toHaveLength(2);
    expect(await plan()).toEqual(["small", "paid"]);
    const wanted = { planId: "big", at: shown.at, dueNow: shown.preview.dueNow };
    expect(await changePlan(me, { ...wanted, dueNow: 1 })).toMatchObject({ code: "conflict" });
    expect(await changePlan(me, { ...wanted, at: new Date(Date.now() - 3_600_000).toISOString() })).toMatchObject({ code: "conflict" });
    const twice = await Promise.all([changePlan(me, wanted), changePlan(me, wanted)]);
    expect(twice.filter((answer) => answer.ok)).toHaveLength(1);
    expect([...fake.invoices.values()].filter((invoice) => invoice.billing_reason === "subscription_update")).toHaveLength(1);
    expect(await plan()).toEqual(["big", "paid"]);
    await deliverEvents(db, fake);
    await drain();
    expect(await kinds()).toEqual(["started", "changed"]);
  });

  it("changes nothing when the bank refuses", async () => {
    const shown = await previewPlanChange(me, "big");
    if (!shown.ok) throw new Error(shown.error);
    fake.cardWorks = false;
    expect(await changePlan(me, { planId: "big", at: shown.at, dueNow: shown.preview.dueNow })).toMatchObject({ ok: false, error: expect.stringContaining("did not go through") });
    expect(await plan()).toEqual(["small", "paid"]);
  });

  it("cancelling keeps what was paid for; it can be taken back until then", async () => {
    const ended = await cancelPlan(me);
    expect(ended).toMatchObject({ ok: true, endsAt: expect.any(String) });
    expect(await plan()).toEqual(["small", "paid"]);
    expect(await previewPlanChange(me, "big")).toMatchObject({ code: "conflict", error: expect.stringContaining("going to end") });
    expect(await resumePlan(me)).toEqual({ ok: true });
    expect((await liveSubscription(db, me.actor.companyId))!.endsAt).toBeNull();
    await cancelPlan(me);
    await deliverEvents(db, fake);
    await drain();
    expect(await kinds()).toEqual(["started", "cancelled", "resumed", "cancelled"]);
    fake.renew((await liveSubscription(db, me.actor.companyId))!.id);
    await deliverEvents(db, fake);
    await drain();
    expect(await plan()).toEqual(["free", null]);
    expect(await resumePlan(me)).toMatchObject({ ok: false });
    expect(await startCheckout(me, { planId: "small" })).toMatchObject({ ok: true });
  });

  it("notices what was done on Stripe's own pages", async () => {
    const live = (await liveSubscription(db, me.actor.companyId))!;
    await me.stripe.endWithPeriod(live.id, true);
    await deliverEvents(db, fake);
    await drain();
    await db.query("update billing_history set created_at = now() - interval '1 hour'");
    await me.stripe.endWithPeriod(live.id, false);
    await deliverEvents(db, fake);
    await drain();
    expect(await kinds()).toEqual(["started", "ending", "resumed"]);
  });

  it("keeps the name of a plan that is no longer offered, and does not limit it", async () => {
    const without = billingSetup(billingEnv([{ id: "free", name: "F", price: "-", default: true, limits: { people: 1 } }, { id: "new", name: "New", price: "x", stripePrice: "price_new" }])) as typeof setup;
    const [customer] = await db.query("select id from billing_customers");
    await syncBilling(db, me.stripe, without, customer!.id);
    expect((await mailboxPlan(db, ACCOUNT, without)).plan).toMatchObject({ id: "former", name: "Test small", limits: {} });
  });

  it("gives the payer the documents and the way to Stripe", async () => {
    const list = await listBillingInvoices(me);
    if (!list.ok) throw new Error(list.error);
    expect(list.invoices).toMatchObject([{ status: "paid", total: 1000, pageUrl: expect.stringContaining("https://"), receiptNumber: expect.any(String) }]);
    expect(await getBillingInvoice(me, list.invoices[0]!.id)).toMatchObject({ ok: true, own: true });
    expect(await getBillingInvoice(me, "in_other")).toMatchObject({ code: "not_found" });
    expect(await openPortal(me, "payment_method_update")).toMatchObject({ ok: true, url: expect.stringContaining("task=payment_method_update") });
  });
});
