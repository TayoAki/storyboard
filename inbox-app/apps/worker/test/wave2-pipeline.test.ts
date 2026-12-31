import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerDeps } from "@app/core";
import {
  approveAction, createSandboxStore, enqueue, getDecisionDetail, ingestMessageEvent, listSenders, rejectAction, reprocessJobKey, requestReprocess,
  ruleStats, runUntilEmpty, updateAccountSettings, type Db,
} from "@app/db";
import { collectDraftContext, registerDraftContext, type DraftContextInput } from "../src/hooks";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner: PlannerDeps = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const counts = async () => ({
  decisions: (await db.query("select count(*)::int as n from decisions"))[0].n,
  actions: (await db.query("select count(*)::int as n from actions_log"))[0].n,
});
const jobs = (where = "true") => db.query(`select key, status, payload from jobs where ${where} order by id`);

describe("reprocessing", () => {
  it("applies a rule written later to an email that matched nothing, replacing the decision in place", async () => {
    const id = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" });
    await drain();
    const before = await decisionFor(db, id);
    expect(before).toMatchObject({ status: "no_match", reprocess_count: 0, reprocessed_at: null });

    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" })).toBe(true);
    expect(await jobs("key like '%:re:%'")).toEqual([{ key: reprocessJobKey(ACCOUNT, id, "r1"), status: "queued", payload: { accountId: ACCOUNT, messageId: id, reprocess: true } }]);
    await drain();

    const after = await decisionFor(db, id);
    // Same row, same date: the old decision is replaced, not added to.
    expect(after).toMatchObject({ id: before.id, created_at: before.created_at, status: "applied", rule_name: "Receipts", source: "static", reprocess_count: 1 });
    expect(after.reprocessed_at).toBeInstanceOf(Date);
    expect(await counts()).toEqual({ decisions: 1, actions: 2 });
    expect(await mailbox(db, id)).toMatchObject({ labels: ["Receipts"], archived: true });
  });

  it("each request has its own key: the same request twice is one job, and a second request changes nothing more", async () => {
    const id = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" });
    await drain();
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });

    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" })).toBe(true);
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" })).toBe(false);
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r2" })).toBe(true);
    expect(await jobs("key like '%:re:%'")).toHaveLength(2);
    await drain();

    // The first request did the work. The second found a decision with actions and left it alone.
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied", reprocess_count: 1 });
    expect(await counts()).toEqual({ decisions: 1, actions: 1 });
    expect((await jobs("key like '%:re:%'")).map((job) => job.status)).toEqual(["done", "done"]);
    // And now it can no longer be requested at all.
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r3" })).toBe(false);
  });

  it("never reprocesses an email that has a real action, even when a job says to", async () => {
    await addRule(db, { name: "Ask first", trustLevel: "suggest", conditions: { subject: "invoice" }, actions: [{ type: "archive" }] });
    const waiting = await deliver(db, { from: "billing@shop.test", subject: "Invoice 1", body: "x" });
    const rejected = await deliver(db, { from: "billing@shop.test", subject: "Invoice 2", body: "x" });
    await drain();
    await rejectAction(db, (await actionsFor(db, rejected))[0].id);
    expect(await decisionFor(db, rejected)).toMatchObject({ status: "skipped" }); // "skipped", but it has an action

    for (const id of [waiting, rejected]) {
      expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" })).toBe(false);
      // Even a job queued behind the command's back is refused by the worker.
      await enqueue(db, { type: "process-message", key: `forced:${id}`, payload: { accountId: ACCOUNT, messageId: id, reprocess: true } });
    }
    const before = { waiting: await decisionFor(db, waiting), rejected: await decisionFor(db, rejected), actions: await db.query("select * from actions_log order by id") };
    // The planner would throw if it were called: the emails are not planned again.
    await drain(fakePlanner());
    expect(await decisionFor(db, waiting)).toEqual(before.waiting);
    expect(await decisionFor(db, rejected)).toEqual(before.rejected);
    expect(await db.query("select * from actions_log order by id")).toEqual(before.actions);
    expect((await jobs("key like 'forced:%'")).map((job) => job.status)).toEqual(["done", "done"]);
  });

  it("stays no_match when nothing matches again, adding the new model usage to the old", async () => {
    const ruleId = await addRule(db, { name: "Newsletters", instructions: "Newsletters and marketing", actions: [{ type: "archive" }] });
    const classify = async () => ({ ruleId: null, confidence: 0.2, reason: "Not a newsletter", usage: { model: "m1", tokensIn: 100, tokensOut: 10 } });
    const id = await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "Noon?" });
    await drain(fakePlanner({ classify }));
    expect(await decisionFor(db, id)).toMatchObject({ status: "no_match", tokens_in: 100, tokens_out: 10 });

    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" })).toBe(true);
    await drain(fakePlanner({ classify: async () => ({ ruleId: null, confidence: 0.1, reason: "Still not a newsletter", usage: { model: "m2", tokensIn: 50, tokensOut: 5 } }) }));
    expect(await decisionFor(db, id)).toMatchObject({ status: "no_match", reason: "Still not a newsletter", model: "m2", tokens_in: 150, tokens_out: 15, reprocess_count: 1 });
    expect(await counts()).toEqual({ decisions: 1, actions: 0 });

    // It is still "no rule matched", so it can be asked again, and this time a rule matches.
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r2" })).toBe(true);
    await drain(fakePlanner({ classify: async () => ({ ruleId, confidence: 0.95, reason: "A newsletter after all", usage: { model: "m2", tokensIn: 50, tokensOut: 5 } }) }));
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied", source: "model", tokens_in: 200, reprocess_count: 2 });
  });

  it("can reprocess an email skipped for the daily AI budget, and leaves the owner's own mail alone", async () => {
    const ruleId = await addRule(db, { name: "Newsletters", instructions: "Newsletters", actions: [{ type: "archive" }] });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, tokens_in) values ('spent', $1, 'spent', 'spent', 'a@b.test', 's', 'r', 'no_match', 5000)", [ACCOUNT]);
    const skipped = await deliver(db, { from: "news@brand.test", subject: "Update", body: "..." });
    await drain();
    expect(await decisionFor(db, skipped)).toMatchObject({ status: "skipped", reason: expect.stringContaining("budget") });

    await db.query("delete from decisions where id = 'spent'"); // a new day
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: skipped, requestId: "r1" })).toBe(true);
    await drain(fakePlanner({ classify: async () => ({ ruleId, confidence: 0.9, reason: "Newsletter" }) }));
    expect(await decisionFor(db, skipped)).toMatchObject({ status: "applied", rule_name: "Newsletters" });

    await createSandboxStore(db, ACCOUNT).insert({
      id: "out1", threadId: "t_out1", kind: "sent", fromName: null, fromEmail: OWNER, toEmail: "client@x.test", subject: "Hi", body: "x",
      labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
    });
    await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: "evt_out1", messageId: "out1", payload: {} });
    await drain();
    const own = await decisionFor(db, "out1");
    await requestReprocess(db, { accountId: ACCOUNT, messageId: "out1", requestId: "r1" });
    await drain();
    expect(await decisionFor(db, "out1")).toEqual(own);
  });

  it("is scoped to the account and to emails the app has seen", async () => {
    expect(await requestReprocess(db, { accountId: ACCOUNT, messageId: "never-seen", requestId: "r1" })).toBe(false);
    const id = await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "Noon?" });
    await drain();
    expect(await requestReprocess(db, { accountId: "acct_other", messageId: id, requestId: "r1" })).toBe(false);
    expect(await jobs("key like '%:re:%'")).toEqual([]);
  });

  it("tells hooks the email was reprocessed, and the sender's figures follow", async () => {
    const id = await deliver(db, { from: "news@brand.test", subject: "Spring sale", body: "Deals" });
    await drain();
    expect((await listSenders(db, ACCOUNT))[0]).toMatchObject({ total: 1, matched: 0, archived: 0 });
    await addRule(db, { name: "Promos", conditions: { subject: "sale" }, actions: [{ type: "archive" }] });
    await requestReprocess(db, { accountId: ACCOUNT, messageId: id, requestId: "r1" });
    await drain();
    // Still one email, now recorded as matched and archived.
    expect((await listSenders(db, ACCOUNT))[0]).toMatchObject({ total: 1, matched: 1, archived: 1 });
  });

  it("a duplicate job for an email no rule matched leaves its decision as it was", async () => {
    const id = await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "Noon?" });
    await drain();
    const before = await decisionFor(db, id);
    await db.query("update jobs set status = 'queued', run_at = now()");
    await drain();
    expect(await decisionFor(db, id)).toEqual(before);
  });
});

describe("approval bookkeeping", () => {
  it("keeps why an action had to ask after it is approved or rejected", async () => {
    await addRule(db, { name: "Ask first", position: 0, trustLevel: "suggest", conditions: { subject: "invoice" }, actions: [{ type: "archive" }] });
    await addRule(db, { name: "Receipts", position: 1, conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    const approved = await deliver(db, { from: "billing@shop.test", subject: "Invoice 1", body: "x" });
    const rejected = await deliver(db, { from: "billing@shop.test", subject: "Invoice 2", body: "x" });
    const waiting = await deliver(db, { from: "billing@shop.test", subject: "Invoice 3", body: "x" });
    const auto = await deliver(db, { from: "billing@shop.test", subject: "Receipt", body: "x" });
    await drain();

    const row = async (id: string) => {
      const [{ status, policy_reason, asked, ask_reason }] = await actionsFor(db, id);
      return { status, policy_reason, asked, ask_reason };
    };
    const ASK = "Rule is in suggest mode";
    expect(await row(waiting)).toEqual({ status: "awaiting_approval", policy_reason: ASK, asked: true, ask_reason: ASK });
    expect(await row(auto)).toEqual({ status: "applied", policy_reason: "Reversible action", asked: false, ask_reason: null });

    expect(await approveAction(db, (await actionsFor(db, approved))[0].id)).toBe(true);
    expect(await rejectAction(db, (await actionsFor(db, rejected))[0].id)).toBe(true);
    expect(await row(approved)).toEqual({ status: "pending", policy_reason: "Approved by user", asked: true, ask_reason: ASK });
    expect(await row(rejected)).toEqual({ status: "rejected", policy_reason: "Rejected by user", asked: true, ask_reason: ASK });
    await drain();
    // Running it, and undoing nothing, changes none of that.
    expect(await row(approved)).toEqual({ status: "applied", policy_reason: "Approved by user", asked: true, ask_reason: ASK });

    // The decision detail carries both, so the timeline can say why it was held.
    const detail = await getDecisionDetail(db, ACCOUNT, (await decisionFor(db, approved)).id);
    expect(detail!.actions[0]).toMatchObject({ policy_reason: "Approved by user", asked: true, ask_reason: ASK });

    // "Needed approval" counts by the flag: waiting, rejected and approved-then-run all count; the automatic one does not.
    const rules = await db.query("select id, name from rules");
    const stats = await ruleStats(db, ACCOUNT);
    expect(stats[rules.find((r) => r.name === "Ask first")!.id]).toMatchObject({ matches: 3, neededApproval: 3 });
    expect(stats[rules.find((r) => r.name === "Receipts")!.id]).toMatchObject({ matches: 1, neededApproval: 0 });
  });

  it("an approval never invents a reason for an action that carried none", async () => {
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dx', $1, 'mx', 'tx', 'a@b.test', 's', 'r', 'awaiting_approval')", [ACCOUNT]);
    // A row as an older version wrote it: waiting, with the reason only in policy_reason.
    await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason) values ('ax', 'dx', 0, 'archive', 1, '{}', 'awaiting_approval', 'Old reason for asking')");
    expect(await approveAction(db, "ax")).toBe(true);
    expect((await db.query("select policy_reason, asked, ask_reason from actions_log where id = 'ax'"))[0]).toEqual({ policy_reason: "Approved by user", asked: true, ask_reason: "Old reason for asking" });
  });
});

describe("inbound events", () => {
  it("records which email a push was about, and the decision detail finds it by that", async () => {
    const id = await deliver(db, { from: "friend@x.test", subject: "Lunch?", body: "Noon?" });
    // A provider whose payload does not name the email (as Composio's does not).
    await db.query("update inbound_events set payload = '{}', provider_event_id = 'opaque-1'");
    expect(await db.query("select message_id from inbound_events")).toEqual([{ message_id: id }]);
    await drain();
    const detail = await getDecisionDetail(db, ACCOUNT, (await decisionFor(db, id)).id);
    expect(detail!.received_at).not.toBeNull();
  });
});

describe("draft context", () => {
  afterEach(() => {
    for (const name of ["style", "snippets", "broken", "empty"]) registerDraftContext(name, null);
    vi.restoreAllMocks();
  });

  const draftRule = () => addRule(db, { name: "Questions", conditions: { subject: "question" }, actions: [{ type: "draft_reply", params: { guidance: "Be brief" } }] });
  /** A planner that records what draftReply was given. */
  function recordingPlanner() {
    const seen: { guidance: string | undefined; context: string | undefined }[] = [];
    const planner = fakePlanner({
      draftReply: async (_message, guidance, context) => {
        seen.push({ guidance, context });
        return { body: "Thanks, will do." };
      },
    });
    return { planner, seen };
  }

  it("passes the combined context from every provider to the model step, under each provider's name", async () => {
    const inputs: DraftContextInput[] = [];
    registerDraftContext("style", async (input) => {
      inputs.push(input);
      return "  Write in short sentences. Sign off with 'Best, Sam'.  ";
    });
    registerDraftContext("snippets", ({ message }) => `Saved snippet for ${message.from.email}: our office hours are 9 to 5.`);
    await draftRule();
    const id = await deliver(db, { from: "dana@acme.test", subject: "A question", body: "When are you open?" });
    const { planner, seen } = recordingPlanner();
    await drain(planner);

    expect(seen).toEqual([{
      guidance: "Be brief",
      context: "[style]\nWrite in short sentences. Sign off with 'Best, Sam'.\n\n[snippets]\nSaved snippet for dana@acme.test: our office hours are 9 to 5.",
    }]);
    // Each provider gets the account and the message.
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.account).toMatchObject({ id: ACCOUNT, email: OWNER });
    expect(inputs[0]!.message).toMatchObject({ id, subject: "A question" });
    expect((await actionsFor(db, id))[0]).toMatchObject({ type: "draft_reply", status: "applied" });
  });

  it("a failing provider does not block drafting, and the others still contribute", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    registerDraftContext("broken", async () => { throw new Error("style store is down"); });
    registerDraftContext("empty", () => "   ");
    registerDraftContext("style", () => "Keep it friendly.");
    await draftRule();
    const id = await deliver(db, { from: "dana@acme.test", subject: "A question", body: "?" });
    const { planner, seen } = recordingPlanner();
    await drain(planner);
    expect(seen).toEqual([{ guidance: "Be brief", context: "[style]\nKeep it friendly." }]);
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied" });
    expect((await db.query("select count(*)::int as n from sandbox_messages where kind = 'draft'"))[0].n).toBe(1);
  });

  it("passes no context when nobody registered one, and runs no provider for mail that needs no draft", async () => {
    await draftRule();
    await deliver(db, { from: "dana@acme.test", subject: "A question", body: "?" });
    const first = recordingPlanner();
    await drain(first.planner);
    expect(first.seen).toEqual([{ guidance: "Be brief", context: undefined }]);

    let calls = 0;
    registerDraftContext("style", () => { calls++; return "x"; });
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await deliver(db, { from: "billing@shop.test", subject: "Receipt", body: "x" });
    await deliver(db, { from: "friend@x.test", subject: "Lunch", body: "x" });
    await drain();
    expect(calls).toBe(0);
  });

  it("registering a name again replaces it, null removes it, and long text is cut", async () => {
    const input = { engine: engineFor(db, fakePlanner()), account: { id: ACCOUNT, user_id: "user_test", provider: "sandbox", email: OWNER, external_id: null, status: "active" }, message: { id: "m" } as any };
    registerDraftContext("style", () => "first");
    registerDraftContext("style", () => "second");
    expect(await collectDraftContext(input)).toBe("[style]\nsecond");
    registerDraftContext("style", () => "x".repeat(10_000));
    expect((await collectDraftContext(input))!.length).toBe("[style]\n".length + 2000);
    registerDraftContext("style", null);
    expect(await collectDraftContext(input)).toBeUndefined();
  });
});
