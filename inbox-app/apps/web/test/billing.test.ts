import { billingHistory, companyOfMailbox, createSession, liveSubscription, syncCompanyBilling, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as cancel from "@/app/api/billing/cancel/route";
import * as change from "@/app/api/billing/change/route";
import * as checkout from "@/app/api/billing/checkout/route";
import * as discount from "@/app/api/billing/discount/route";
import * as invoice from "@/app/api/billing/invoices/[id]/route";
import * as portal from "@/app/api/billing/portal/route";
import * as refresh from "@/app/api/billing/refresh/route";
import * as resume from "@/app/api/billing/resume/route";
import * as webhook from "@/app/api/billing/webhook/route";
import { classifyPath, gatedPage } from "@/lib/auth/policy";
import { setBillingStripe } from "@/lib/billing";
import { planLimitLines, sitePlans } from "@/lib/site/config";
import { billingEnv, buy, clientOf, contextFor, HOOK_SECRET, newFake } from "../../../packages/db/test/billing-world";
import type { FakeStripe } from "../../../packages/db/test/fake-stripe";
import { ACCOUNT, call, callProxy, callThroughProxy, OTHER, OTHER_USER, reset, setupDb, USER } from "./helpers";

let db: Db;
let fake: FakeStripe;
const on = () => Object.assign(process.env, billingEnv());
const off = () => { for (const key of Object.keys(billingEnv())) delete process.env[key]; };
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("delete from billing_events");
  await db.query("delete from billing_endings");
  on();
  fake = newFake();
  setBillingStripe(() => clientOf(fake));
});
afterAll(async () => { off(); setBillingStripe(null); await db.close(); });

const company = async (mailboxId: string) => (await companyOfMailbox(db, mailboxId))!;
/** Puts the second person into the first one's mailbox with a role, and into its company: whoever is an admin in one is so in the other. */
async function share(role: string) {
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
  await db.query("update organization_members set role = $3 where organization_id = $1 and user_id = $2", [await company(ACCOUNT), OTHER_USER, role === "admin" ? "admin" : "member"]);
  await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
}
async function bought(userId = USER, mailboxId = ACCOUNT) {
  const context = await contextFor(db, fake, userId, mailboxId);
  const subscription = await buy(context, fake);
  await syncCompanyBilling(db, context.stripe, context.setup, await company(mailboxId));
  return subscription;
}

const ROUTES = [
  { path: "/api/billing/checkout", module: checkout, body: { planId: "small" } }, { path: "/api/billing/change", module: change, body: { planId: "big", at: new Date().toISOString(), dueNow: 1 } },
  { path: "/api/billing/cancel", module: cancel, body: {} }, { path: "/api/billing/resume", module: resume, body: {} }, { path: "/api/billing/discount", module: discount, body: { code: "X" } },
  { path: "/api/billing/portal", module: portal, body: { task: null } }, { path: "/api/billing/refresh", module: refresh, body: {} },
];

describe("the routes", () => {
  it("lead through a purchase, a change, a cancellation and back", async () => {
    const started = await call(checkout.POST, { body: { planId: "small" } });
    expect([started.status, started.json.url]).toEqual([200, expect.stringContaining("/pay/")]);
    expect((await call(refresh.POST, { body: {} })).json).toEqual({ ok: true, status: null });
    fake.pay([...fake.sessions.keys()][0]!);
    expect((await call(refresh.POST, { body: {} })).json).toEqual({ ok: true, status: "active" });
    expect((await call(checkout.POST, { body: { planId: "small" } })).status).toBe(409);
    expect((await call(change.POST, { body: { planId: "big", at: new Date().toISOString(), dueNow: 1 } })).status).toBe(409);
    expect((await call(cancel.POST, { body: {} })).json).toMatchObject({ ok: true, endsAt: expect.any(String) });
    expect((await call(resume.POST, { body: {} })).status).toBe(200);
    expect((await call(discount.POST, { body: { code: "NOPE" } })).status).toBe(400);
    expect((await call(portal.POST, { body: { task: "customer_update" } })).json.url).toContain("/portal/");
    expect((await db.query("select kind from audit_events where kind like 'billing%' order by id")).map((row) => row.kind)).toEqual(["billing_checkout", "billing_cancelled", "billing_resumed"]);
  });

  it("answer signed-out people and other sites with a refusal", async () => {
    for (const { path, module, body } of ROUTES) {
      expect((await call(module.POST, { body, as: "nobody" })).status, path).toBe(401);
      expect((await callProxy({ path, method: "POST", as: "nobody" })).status, path).toBe(401);
      expect((await callProxy({ path, method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } })).status, path).toBe(403);
    }
    expect(fake.requests).toHaveLength(0);
  });

  it("ask for a fresh sign-in before anything that moves money", async () => {
    await bought();
    const { token } = await createSession(db, { userId: USER, method: "dev", userAgent: "vitest" });
    await db.query("update sessions set created_at = now() - interval '1 hour' where user_id = $1", [USER]);
    const before = fake.requests.length;
    for (const { path, module, body } of ROUTES.filter((route) => !/discount|refresh/.test(route.path))) {
      const answer = await call(module.POST, { body, as: { token } });
      expect([answer.status, answer.json.confirm], path).toEqual([403, "sign_in"]);
    }
    expect(fake.requests.length).toBe(before);
  });

  it("say plainly when Stripe cannot be reached, and change nothing", async () => {
    await bought();
    fake.down = true;
    const answer = await call(cancel.POST, { body: {} });
    expect([answer.status, answer.json.error]).toEqual([503, expect.stringContaining("cannot be reached")]);
    expect((await liveSubscription(db, await company(ACCOUNT)))!.endsAt).toBeNull();
  });

  it("open an invoice for the payer only", async () => {
    await bought();
    const [paid] = [...fake.invoices.values()];
    const open = (as: "web" | "other", id = paid!.id) => call(invoice.GET, { params: { id }, url: `/api/billing/invoices/${id}?as=pdf`, as });
    const mine = await open("web");
    expect([mine.status, mine.headers.get("location")]).toEqual([303, paid!.invoice_pdf]);
    expect([(await open("other")).status, (await open("web", "in_unknown")).status, (await open("web", "..%2Fcustomers")).status]).toEqual([404, 404, 404]);
    await share("admin");
    expect((await open("other")).status).toBe(403);
    await share("viewer");
    expect((await open("other")).status).toBe(404);
  });
});

describe("roles", () => {
  it("viewers and members cannot buy, change or resume, at the proxy and in the route", async () => {
    await bought();
    for (const role of ["viewer", "member"]) {
      await share(role);
      for (const { path, module, body } of ROUTES) {
        const through = await callThroughProxy(module.POST, { path, method: "POST", body, as: "other" });
        expect(through.status, `${role} ${path}`).toBe(path.endsWith("/portal") ? 404 : 403);
      }
      // As if the proxy had let them pass: the rules underneath say no as well.
      for (const { path, module, body } of ROUTES.filter((route) => /checkout|change|resume|discount|cancel/.test(route.path))) expect((await call(module.POST, { body, as: "other", need: "self" })).status, `${role} ${path}`).toBe(403);
    }
    expect((await liveSubscription(db, await company(ACCOUNT)))!.endsAt).toBeNull();
  });

  it("someone who pays can still cancel as a viewer", async () => {
    await share("admin");
    await bought(OTHER_USER);
    await share("viewer");
    const done = await callThroughProxy(cancel.POST, { path: "/api/billing/cancel", method: "POST", body: {}, as: "other" });
    expect(done.status).toBe(200);
    expect((await liveSubscription(db, await company(ACCOUNT)))!.endsAt).not.toBeNull();
  });

  it("another person's mailbox is never touched", async () => {
    await bought();
    for (const { path, module, body } of ROUTES.filter((route) => !/checkout|refresh/.test(route.path))) expect([404, 409], path).toContain((await call(module.POST, { body, as: "other" })).status);
    await call(refresh.POST, { body: {}, as: "other" });
    expect(await liveSubscription(db, await company(OTHER))).toBeNull();
    expect((await billingHistory(db, await company(OTHER))).entries).toEqual([]);
    expect((await liveSubscription(db, await company(ACCOUNT)))!.endsAt).toBeNull();
  });
});

describe("the webhook", () => {
  const send = (raw: string, header: string | null = fake.sign(raw, HOOK_SECRET)) => callThroughProxy(webhook.POST, { path: "/api/billing/webhook", method: "POST", raw, as: "nobody", headers: header ? { "stripe-signature": header } : {} });
  const jobs = async () => (await db.query("select 1 from jobs where type = 'billing-event'")).length;

  it("takes a signed event without a session, once, and answers a repeat with yes", async () => {
    await buy(await contextFor(db, fake, USER, ACCOUNT), fake);
    const raw = JSON.stringify(fake.events[0]);
    const answers = await Promise.all([send(raw), send(raw), send(raw)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(await jobs()).toBe(1);
    expect((await send(raw)).json).toEqual({ received: true, ignored: true });
    expect(await jobs()).toBe(1);
  });

  it("refuses anything not signed, changed on the way, or old", async () => {
    const raw = JSON.stringify({ id: "evt_1", object: "event", type: "customer.subscription.updated", created: 1, data: { object: { id: "sub_1", object: "subscription", customer: "cus_1" } } });
    for (const header of [null, "", "t=1,v1=00", fake.sign(raw, "another"), fake.sign(`${raw} `, HOOK_SECRET), fake.sign(raw, HOOK_SECRET, Math.floor(Date.now() / 1000) - 3600)]) expect((await send(raw, header)).status, String(header)).toBe(400);
    expect(await db.query("select 1 from billing_events")).toHaveLength(0);
    expect((await send("not json")).status).toBe(200); // signed, but not an event: asking again would not help
    expect(await db.query("select 1 from billing_events")).toHaveLength(0);
  });

  it("is the only open address of this area", () => {
    for (const path of ["/api/billing/webhook", "/api/billing/webhook/"]) expect(classifyPath(path), path).toBe("exempt");
    for (const path of ["/api/billing", "/api/billing/webhook/x", "/api/billing/webhooks", "/api/billing/webhook.json", "/api/billing/Webhook", "/api/billing/%77ebhook", "/api/billing/webhook%2F..%2Fcancel", "/api//billing/webhook", "/billing/webhook", ...ROUTES.map((route) => route.path), "/api/billing/invoices/in_1", "/billing", "/billing/plans"]) expect(classifyPath(path), path).toBe("protected");
  });
});

describe("where no plans are sold", () => {
  beforeEach(off);
  const PAGES = ["plans", "plans/small", "return", "invoices", "invoices/in_1", "payment", "details", "cancel", "discount", "history"].map((path) => `/billing/${path}`);

  it("the plan and its use are there; nothing about buying can be reached", async () => {
    for (const path of ["/billing", "/billing/", "/billing/usage"]) expect((await callProxy({ path })).passed, path).toBe(true);
    for (const path of PAGES) { expect(gatedPage(path), path).toBe("billing"); expect((await callProxy({ path })).status, path).toBe(404); }
    for (const { path, module, body } of ROUTES) expect((await call(module.POST, { body })).status, path).toBe(404);
    expect((await call(webhook.POST, { raw: "{}", headers: { "stripe-signature": fake.sign("{}", "") } })).status).toBe(404);
    expect(fake.requests).toHaveLength(0);
    on();
    for (const path of PAGES) expect((await callProxy({ path })).passed, path).toBe(true);
  });

  it("half a configuration sells nothing either", async () => {
    Object.assign(process.env, billingEnv(), { STRIPE_WEBHOOK_SECRET: "" });
    expect((await callProxy({ path: "/billing/plans" })).status).toBe(404);
    expect((await call(checkout.POST, { body: { planId: "small" } })).status).toBe(404);
  });
});

it("the pricing page shows the same plans as the app, and limits only where they are applied", () => {
  const env = billingEnv();
  expect(sitePlans(env).map((plan) => plan.name)).toEqual(["Test free", "Test small", "Test big"]);
  expect(planLimitLines(env)!["Test free"]).toContain("Up to 1 person");
  expect(planLimitLines({ SITE_PLANS_JSON: env.SITE_PLANS_JSON })).toBeNull();
  // What only the server needs is not handed to the public page.
  expect(JSON.stringify(sitePlans(env))).not.toContain("price_small");
});
