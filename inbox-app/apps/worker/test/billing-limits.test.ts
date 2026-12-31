import {
  acceptInvitation, aiLimitReached, billingSetup, countPlanProblems, createApiKey, createInvitation, createWebhook, exportAccountData, loadEngineSettings, mailboxPlan, memberAccess, planStatus, requestSendDraft, rotateApiKey, runUntilEmpty, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { billingEnv, TEST_PLANS } from "../../../packages/db/test/billing-world";
import { ACCOUNT, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, sent, setupDb } from "./harness";

let db: Db;
const configure = (plans: unknown = TEST_PLANS) => Object.assign(process.env, billingEnv(plans));
const clear = () => { for (const key of Object.keys(billingEnv())) delete process.env[key]; };
beforeAll(async () => { db = await setupDb(); process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64"); });
beforeEach(async () => { await reset(db); configure(); });
afterAll(async () => { clear(); await db.close(); });

const me = async () => (await memberAccess(db, "user_test", ACCOUNT))!;
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
/** Emails the AI has read this month. */
async function read(count: number, when = "now()") {
  await db.query(`insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, model, created_at) select 'dec_' || md5(random()::text), $1, 'm' || md5(random()::text), 't', 'a@b.test', 's', 'r', 'done', 'test-model', ${when} from generate_series(1, $2::int)`, [ACCOUNT, count]);
}

describe("without Stripe", () => {
  it("everyone is on the self-hosted plan, whatever plans are written down, and nothing is limited", async () => {
    clear();
    process.env.SITE_PLANS_JSON = JSON.stringify(TEST_PLANS);
    await read(50);
    expect((await mailboxPlan(db, ACCOUNT, billingSetup())).plan).toMatchObject({ name: "Self-hosted", limits: {} });
    expect((await planStatus(db, ACCOUNT)).uses.every((use) => use.level === "unlimited")).toBe(true);
    expect([await aiLimitReached(db, ACCOUNT), await countPlanProblems(db, ACCOUNT)]).toEqual([false, 0]);
    for (let n = 0; n < 3; n++) expect(await createInvitation(db, await me(), { role: "member" })).toMatchObject({ ok: true });
  });
});

describe("emails read by the AI", () => {
  const engine = () => loadEngineSettings(db, ACCOUNT, { classifyModel: "a", draftModel: "b" });
  it("warn before the limit, stop at it, and start again with the month", async () => {
    await read(3);
    expect(await countPlanProblems(db, ACCOUNT)).toBe(0);
    await read(1);
    expect([(await planStatus(db, ACCOUNT)).uses.find((use) => use.key === "aiEmailsPerMonth"), await countPlanProblems(db, ACCOUNT), (await engine()).overBudget]).toEqual([{ key: "aiEmailsPerMonth", used: 4, limit: 5, level: "near" }, 1, false]);
    await read(1);
    expect((await engine()).overBudget).toBe(true);
    await db.query("update decisions set created_at = date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '1 second'");
    expect((await engine()).overBudget).toBe(false);
  });

  it("over the limit no mail is lost, fixed rules go on, waiting work runs, and an email for the AI is left alone", async () => {
    await read(5);
    await addRule(db, { name: "Fixed", conditions: { subject: "news" }, actions: [{ type: "archive" }] });
    const send = await requestSendDraft(db, { accountId: ACCOUNT, draftId: await draft() });
    expect(send.ok).toBe(true);
    const fixed = await deliver(db, { from: "x@list.test", subject: "news", body: "." });
    await drain();
    expect((await mailbox(db, fixed))!.archived).toBe(true);
    expect(await sent(db)).toHaveLength(1);
    await addRule(db, { name: "Asks the AI", instructions: "Emails about invoices", actions: [{ type: "archive" }] });
    const needs = await deliver(db, { from: "y@shop.test", subject: "hello", body: "." });
    await drain(); // the test's AI fails the test when it is called
    expect(await mailbox(db, needs)).toMatchObject({ archived: false });
    expect(await decisionFor(db, needs)).toMatchObject({ status: "skipped", model: null, reason: "This month’s emails for the AI are used up on this plan, so this email was not checked by AI" });
    expect(await exportAccountData(db, ACCOUNT)).not.toBeNull();
  });
  async function draft() {
    await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_email, to_email, subject, body) values ('dr_1', $1, 't_dr', 'draft', $2, 'to@else.test', 'Hi', 'Hi')", [ACCOUNT, OWNER]);
    return "dr_1";
  }
});

describe("people, keys and webhooks", () => {
  it("count open invitations as places, and check again when one is used", async () => {
    configure([{ ...TEST_PLANS[0], limits: { people: 2 } }, TEST_PLANS[1]]);
    const made = await createInvitation(db, await me(), { role: "member" });
    if (!made.ok) throw new Error(made.error);
    expect(await createInvitation(db, await me(), { role: "member" })).toMatchObject({ ok: false, error: expect.stringContaining("open invitations included") });
    await db.query("insert into users (id, email) values ('user_new', 'new@elsewhere.test'), ('user_in', 'in@elsewhere.test')");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_in', $1, 'member')", [ACCOUNT]);
    const user = { id: "user_new", email: "new@elsewhere.test", name: null };
    expect(await acceptInvitation(db, made.token, user)).toMatchObject({ ok: false, error: expect.stringContaining("as its plan allows") });
    // The invitation is not used up: with room again it works.
    configure([{ ...TEST_PLANS[0], limits: { people: 3 } }, TEST_PLANS[1]]);
    expect(await acceptInvitation(db, made.token, user)).toMatchObject({ ok: true });
  });

  it("two requests at once cannot both take the last place", async () => {
    const make = () => createApiKey(db, ACCOUNT, { name: "K", scopes: ["read"] }).then(() => "made", (error) => error.code);
    expect((await Promise.all([make(), make(), make()])).sort()).toEqual(["limit", "limit", "made"]);
  });

  it("an existing key can still be replaced, and what is there stays when the limit is lower", async () => {
    const { key } = await createApiKey(db, ACCOUNT, { name: "K", scopes: ["read"] });
    expect(await rotateApiKey(db, ACCOUNT, key.id)).not.toBeNull();
    configure([{ ...TEST_PLANS[0], limits: { apiKeys: 0, webhooks: 0 } }, TEST_PLANS[1]]);
    expect((await db.query("select 1 from api_keys where revoked_at is null")).length).toBeGreaterThan(0);
    await expect(createApiKey(db, ACCOUNT, { name: "L", scopes: ["read"] })).rejects.toThrow(/allows no API keys/);
    expect(await createWebhook(db, ACCOUNT, { name: "W", url: "https://hooks.example/x", events: ["action.done"] })).toMatchObject({ ok: false, error: expect.stringContaining("allows no webhooks") });
  });
});
