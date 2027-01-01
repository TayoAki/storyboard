import {
  billingHistory, cancelClosure, cancelPlan, changeCompanyRole, companyOfMailbox, createInvitation, deleteAccountData, endingsWaiting, getBillingInvoice, leaveCompany, listBillingInvoices, liveSubscription, memberAccess, openPortal, paidByPerson, previewPlanChange, removeFromCompany, removeMailbox, requestClosure, resumePlan, runBillingEndings, runClosure, runUntilEmpty, startCheckout, transferCompany, type BillingContext, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { billingEnv, buy, clientOf, contextFor, deliverEvents, newFake } from "../../../packages/db/test/billing-world";
import type { FakeStripe } from "../../../packages/db/test/fake-stripe";
import { setStripe } from "../src/features/billing";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";
import { findText } from "./security-fill";

/** The person who pays and the mailbox part ways. Nobody may be charged after leaving, and leaving never waits for Stripe. */
let db: Db;
let fake: FakeStripe;
const ME = "user_test";
beforeAll(async () => { db = await setupDb(); Object.assign(process.env, billingEnv()); vi.spyOn(console, "error").mockImplementation(() => {}); });
let COMPANY = "";
beforeEach(async () => {
  await reset(db);
  for (const table of ["billing_events", "billing_endings", "jobs", "audit_events"]) await db.query(`delete from ${table}`);
  fake = newFake();
  setStripe(() => clientOf(fake));
  await db.query("insert into users (id, email) values ('user_mate', 'mate@elsewhere.test')");
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_mate', $1, 'admin')", [ACCOUNT]);
  COMPANY = (await companyOfMailbox(db, ACCOUNT))!;
  await admin();
});
/** Runs the company with its owner. */
const admin = () => db.query("insert into organization_members (organization_id, user_id, role) values ($1, 'user_mate', 'admin') on conflict (organization_id, user_id) do update set role = 'admin'", [COMPANY]);
const by = (userId: string) => ({ companyId: COMPANY, userId, name: userId });
afterAll(async () => { setStripe(null); vi.restoreAllMocks(); for (const key of Object.keys(billingEnv())) delete process.env[key]; await db.close(); });

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
const as = (userId: string) => contextFor(db, fake, userId, ACCOUNT);
const actor = async (userId: string) => (await memberAccess(db, userId, ACCOUNT))!;
const atStripe = (id: string) => { const held = fake.subscriptions.get(id)!; return held.status === "canceled" ? "ended" : held.cancel_at_period_end ? "ending" : held.status; };
const alone = async () => { await db.query("delete from mailbox_members where user_id = 'user_mate'"); await db.query("delete from organization_members where user_id = 'user_mate'"); };
const overdue = () => db.query("update account_closures set delete_after = now() - interval '1 minute'");
async function paidBy(context: BillingContext): Promise<string> {
  const { id } = await buy(context, fake);
  await deliverEvents(db, fake);
  await drain();
  return id;
}

describe("closing the account of whoever pays", () => {
  it("stops the renewal at once, and ends the subscription when the account is deleted", async () => {
    const id = await paidBy(await as(ME));
    await alone();
    expect(await paidByPerson(db, ME)).toMatchObject([{ planName: "Test small", companyId: COMPANY }]);
    expect((await requestClosure(db, ME)).ok).toBe(true);
    await drain();
    expect(atStripe(id)).toBe("ending");
    await overdue();
    expect(await runClosure(db, ME, async () => {})).toBe("deleted");
    expect(await db.query("select stripe_id from billing_endings")).toEqual([{ stripe_id: id }]);
    expect(await findText(db, [ME, ACCOUNT, "me@mycompany.com"])).toEqual({});
    await drain();
    expect(atStripe(id)).toBe("ended");
    expect(await endingsWaiting(db)).toBe(0);
  });

  it("goes on without Stripe, and the ending is tried until it works", async () => {
    const id = await paidBy(await as(ME));
    await alone();
    fake.down = true;
    expect((await requestClosure(db, ME)).ok).toBe(true);
    await drain();
    await overdue();
    expect(await runClosure(db, ME, async () => {})).toBe("deleted");
    await drain();
    expect(atStripe(id)).toBe("active");
    expect(await db.query("select attempts from billing_endings")).toEqual([{ attempts: 1 }]);
    expect(await db.query("select 1 from jobs where type = 'billing-endings' and status = 'queued' and run_at > now()")).toHaveLength(1);
    // Hourly at first, then daily, and never given up.
    await db.query("update billing_endings set attempts = 500, next_try_at = now() - interval '1 minute'");
    await drain();
    await runBillingEndings(db, clientOf(fake), { on: false, problem: null, plans: [] });
    const [row] = await db.query("select attempts, next_try_at > now() + interval '20 hours' as daily from billing_endings");
    expect(row).toEqual({ attempts: 501, daily: true });
    fake.down = false;
    // Even when the plans can no longer be read, the key alone is enough.
    await runBillingEndings(db, clientOf(fake), { on: false, problem: "x", plans: [] }, new Date(Date.now() + 2 * 86_400_000));
    expect(atStripe(id)).toBe("ended");
    expect(await endingsWaiting(db)).toBe(0);
  });

  it("with a payment open it ends at once, or Stripe would go on trying the card", async () => {
    const id = await paidBy(await as(ME));
    await alone();
    fake.cardWorks = false;
    fake.renew(id);
    await deliverEvents(db, fake);
    await drain();
    await requestClosure(db, ME);
    await drain();
    expect(atStripe(id)).toBe("ended");
  });

  it("coming back does not start charging again by itself; the person can take it back", async () => {
    const id = await paidBy(await as(ME));
    await alone();
    await requestClosure(db, ME);
    await drain();
    expect(await cancelClosure(db, ME)).toBe("cancelled");
    await drain();
    expect(atStripe(id)).toBe("ending");
    expect(await resumePlan(await as(ME))).toEqual({ ok: true });
    expect(atStripe(id)).toBe("active");
  });

  it("a purchase that was still open cannot be finished afterwards, and one finished in the last moment is ended", async () => {
    const started = await startCheckout(await as(ME), { planId: "small" });
    expect(started.ok).toBe(true);
    const session = [...fake.sessions.keys()][0]!;
    await alone();
    await requestClosure(db, ME);
    fake.pay(session);
    await overdue();
    await runClosure(db, ME, async () => {});
    await deliverEvents(db, fake); // for a customer nobody knows any more
    await drain();
    expect([...fake.subscriptions.values()].map((entry) => entry.status)).toEqual(["canceled"]);
    expect(await endingsWaiting(db)).toBe(0);
  });

  it("a purchase finished during the waiting period is set to end", async () => {
    await startCheckout(await as(ME), { planId: "small" });
    await alone();
    await requestClosure(db, ME);
    const { id } = fake.pay([...fake.sessions.keys()][0]!);
    await deliverEvents(db, fake);
    await drain();
    expect(atStripe(id)).toBe("ending");
  });
});

describe("the company goes on without whoever paid", () => {
  it("handing it over ends the old owner's payments with the period; the plan stays until then", async () => {
    const id = await paidBy(await as(ME));
    expect(await transferCompany(db, by(ME), "user_mate")).toEqual({ ok: true });
    await drain();
    expect(atStripe(id)).toBe("ending");
    expect((await liveSubscription(db, COMPANY))!.status).toBe("active");
    expect((await billingHistory(db, COMPANY)).entries[0]).toMatchObject({ kind: "ending", actor: null, detail: { why: "handed_over" } });
    // The new owner cannot spend on the old owner's card, and buys when it has ended.
    const next = await as("user_mate");
    expect(await resumePlan(next)).toMatchObject({ code: "not_allowed" });
    expect(await startCheckout(next, { planId: "small" })).toMatchObject({ code: "conflict" });
    fake.renew(id);
    await deliverEvents(db, fake);
    await drain();
    expect(await startCheckout(next, { planId: "small" })).toMatchObject({ ok: true });
  });

  it("an admin who paid and leaves, or is removed, stops paying", async () => {
    const first = await paidBy(await as("user_mate"));
    expect(await leaveCompany(db, by("user_mate"))).toEqual({ ok: true });
    await drain();
    expect(atStripe(first)).toBe("ending");
    fake.renew(first);
    await deliverEvents(db, fake);
    await drain();
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_mate', $1, 'admin')", [ACCOUNT]);
    await admin();
    const second = await paidBy(await as("user_mate"));
    expect(await removeFromCompany(db, by(ME), "user_mate")).toEqual({ ok: true });
    fake.down = true;
    await drain();
    expect(atStripe(second)).toBe("active");
    fake.down = false;
    await runBillingEndings(db, clientOf(fake), (await as(ME)).setup);
    expect(atStripe(second)).toBe("ending");
  });

  it("removing or emptying a mailbox does not touch it; with the company's last person it ends at once", async () => {
    const id = await paidBy(await as(ME));
    await deleteAccountData(db, ACCOUNT);
    await alone();
    expect((await removeMailbox(db, { userId: ME, mailboxId: ACCOUNT })).removed).toBe(true);
    await drain();
    expect([atStripe(id), (await liveSubscription(db, COMPANY))?.id]).toEqual(["active", id]);
    expect(await leaveCompany(db, by(ME))).toEqual({ ok: true });
    await drain();
    expect(atStripe(id)).toBe("ended");
    expect(await db.query("select 1 from billing_customers union all select 1 from organizations where id = $1", [COMPANY])).toHaveLength(0);
  });
});

describe("who may do what", () => {
  it("nobody spends on a colleague's card, but any admin can end the plan", async () => {
    const id = await paidBy(await as("user_mate"));
    const owner = await as(ME);
    expect(await previewPlanChange(owner, "big")).toMatchObject({ code: "not_allowed" });
    expect(await openPortal(owner, null)).toMatchObject({ code: "not_found" });
    const list = await listBillingInvoices(owner);
    expect(list).toMatchObject({ ok: true, own: false, invoices: [{ total: 1000, pageUrl: null, pdfUrl: null }] });
    if (list.ok) expect(await getBillingInvoice(owner, list.invoices[0]!.id)).toMatchObject({ invoice: { pageUrl: null, pdfUrl: null }, own: false });
    expect(await cancelPlan(owner)).toMatchObject({ ok: true });
    expect(atStripe(id)).toBe("ending");
  });

  it("whoever pays can stop paying and see their invoices even when they do not run the company any more, and nothing else", async () => {
    const id = await paidBy(await as("user_mate"));
    await changeCompanyRole(db, by(ME), "user_mate", "member");
    const payer = await as("user_mate");
    expect(await previewPlanChange(payer, "big")).toMatchObject({ code: "not_allowed" });
    expect(await startCheckout(payer, { planId: "big" })).toMatchObject({ code: "not_allowed" });
    expect(await openPortal(payer, null)).toMatchObject({ ok: true });
    expect(await listBillingInvoices(payer)).toMatchObject({ own: true, invoices: [{ total: 1000 }] });
    expect(await cancelPlan(payer)).toMatchObject({ ok: true });
    expect(await resumePlan(payer)).toMatchObject({ code: "not_allowed" });
    expect(atStripe(id)).toBe("ending");
  });

  it("a member who does not pay can end nothing and sees no invoice", async () => {
    const id = await paidBy(await as(ME));
    await changeCompanyRole(db, by(ME), "user_mate", "member");
    const mate = await as("user_mate");
    expect(await cancelPlan(mate)).toMatchObject({ code: "not_allowed" });
    expect(await listBillingInvoices(mate)).toMatchObject({ invoices: [] });
    expect(atStripe(id)).toBe("active");
  });

  it("two people who pay at the same moment: one subscription stays, the later one is ended", async () => {
    await startCheckout(await as(ME), { planId: "small" });
    const mine = [...fake.sessions.keys()][0]!;
    const { id } = fake.pay(mine);
    fake.now += 5;
    // The other purchase had been started before the first was finished.
    const other = await clientOf(fake).createCustomer({ email: "mate@elsewhere.test", installation: "https://app.example", key: "k" });
    await db.query("insert into billing_customers (id, organization_id, payer_user_id, stripe_customer_id) values ('bcu_mate', $1, 'user_mate', $2)", [COMPANY, other]);
    const session = await clientOf(fake).startCheckout({ customerId: other, items: [{ price: "price_big", quantity: 1 }], successUrl: "x", cancelUrl: "y", installation: "https://app.example", automaticTax: false, key: "k2" });
    const second = fake.pay(session.id);
    await deliverEvents(db, fake, (events) => events.reverse());
    await drain();
    expect([atStripe(id), atStripe(second.id)]).toEqual(["active", "ended"]);
    expect((await billingHistory(db, COMPANY)).entries.map((entry) => entry.kind)).toContain("duplicate_ended");
  });
});

it("an invitation beyond the plan is refused, and nobody who is in is ever put out", async () => {
  // The free test plan allows one person; two are in already.
  expect(await createInvitation(db, await actor(ME), { role: "member" })).toMatchObject({ ok: false, error: expect.stringContaining("allows 1 person") });
  expect(await db.query("select 1 from mailbox_members where mailbox_id = $1", [ACCOUNT])).toHaveLength(2);
});
