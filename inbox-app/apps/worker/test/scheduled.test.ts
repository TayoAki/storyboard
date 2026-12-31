import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityCounts, approveAction, changeScheduled, createSandboxStore, getDecisionDetail, getScheduledAction, listActivity, listReviewItems, listScheduled, listScheduledBetween,
  listScheduledHistory, MAX_RESCHEDULE_DAYS, runUntilEmpty, type Db, type ScheduleChange,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { runScheduledAction } from "../src/execute";
import { ACCOUNT, OWNER, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const engine = (wrap?: (p: MailProvider) => MailProvider) => engineFor(db, fakePlanner(), wrap);
const drain = () => runUntilEmpty(db, handlersFor(engine()), { backoffSeconds: 0 });
const mail = { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" };
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);
const events = (id: string) => db.query("select kind, actor, detail from action_events where action_id = $1 order by id", [id]);
const jobs = (id: string) => db.query("select key, status from jobs where type = 'run-scheduled-action' and payload->>'actionId' = $1", [id]);

const laterRule = (extra: object = {}) => addRule(db, { name: "Later", conditions: { subject: "receipt" }, actions: [{ type: "archive", delayMinutes: 2880, cancelIf: ["replied"] }], ...extra });
/** Emails with one delayed action each; returns [message id, action id] pairs. */
async function waiting(count: number): Promise<{ message: string; action: string }[]> {
  const messages = [];
  for (let index = 0; index < count; index++) messages.push(await deliver(db, mail));
  await drain();
  return Promise.all(messages.map(async (message) => ({ message, action: (await actionsFor(db, message))[0].id })));
}
async function foreignAction(): Promise<string> {
  await db.query("insert into users (id, email) values ('user_other', 'other@elsewhere.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_other', 'user_other', 'sandbox', 'other@elsewhere.test')");
  await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dec_o', 'acct_other', 'm_o', 't_o', 'a@b.test', 'Private', 'r', 'scheduled')");
  await db.query("insert into actions_log (id, decision_id, position, type, tier, status, policy_reason, run_at, delay_minutes) values ('act_o', 'dec_o', 0, 'archive', 1, 'scheduled', 'r', now() + interval '1 day', 1440)");
  return "act_o";
}

describe("changing many scheduled actions", () => {
  it("cancels what it can, reports the rest one by one, and touches nothing of another account", async () => {
    await laterRule();
    const [a, b, c] = await waiting(3);
    const foreign = await foreignAction();
    await changeScheduled(db, ACCOUNT, [{ id: b!.action, change: "run_now" }]);
    await drain(); // b has run

    const change = (id: string): ScheduleChange => ({ id, change: "cancel" });
    const request = [a!.action, b!.action, foreign, "act_missing", c!.action, a!.action].map(change);
    const results = await changeScheduled(db, ACCOUNT, request);
    expect(results.map((r) => [r.id, r.ok, r.outcome])).toEqual([
      [a!.action, true, "cancelled"], [b!.action, false, "not_scheduled"], [foreign, false, "not_found"], ["act_missing", false, "not_found"], [c!.action, true, "cancelled"],
    ]);
    expect(results[1]!.message).toBe("This has already run.");
    expect((await db.query("select status from actions_log where id = $1", [foreign]))[0].status).toBe("scheduled");
    expect(await decisionFor(db, a!.message)).toMatchObject({ status: "skipped" });

    // The same request again: still a success, and nothing is recorded twice.
    expect((await changeScheduled(db, ACCOUNT, request)).map((r) => r.outcome)).toEqual(["already_cancelled", "not_scheduled", "not_found", "not_found", "already_cancelled"]);
    expect((await events(a!.action)).map((e) => [e.kind, e.actor])).toEqual([["schedule_cancelled", OWNER]]);
    expect(await events(foreign)).toEqual([]);
  });

  it("moves actions, refuses times that make no sense, and is safe to repeat", async () => {
    await laterRule();
    const [a, b] = await waiting(2);
    const before = (await getScheduledAction(db, ACCOUNT, a!.action))!.action.runAt;
    const runAt = inHours(5);
    const request: ScheduleChange[] = [{ id: a!.action, change: "reschedule", runAt }, { id: b!.action, change: "reschedule", runAt: new Date(Date.now() - 1000) }];
    expect(await changeScheduled(db, ACCOUNT, request)).toMatchObject([{ ok: true, outcome: "rescheduled", runAt: runAt.toISOString() }, { ok: false, outcome: "bad_time" }]);
    expect(await changeScheduled(db, ACCOUNT, [request[0]!])).toMatchObject([{ ok: true, outcome: "unchanged" }]);
    expect(await changeScheduled(db, ACCOUNT, [{ id: b!.action, change: "reschedule", runAt: inHours(24 * (MAX_RESCHEDULE_DAYS + 1)) }])).toMatchObject([{ ok: false, outcome: "bad_time" }]);
    expect(await changeScheduled(db, ACCOUNT, [{ id: b!.action, change: "reschedule", runAt: new Date(Number.NaN) }])).toMatchObject([{ ok: false, outcome: "bad_time" }]);

    expect(await events(a!.action)).toMatchObject([{ kind: "rescheduled", detail: { from: before, to: runAt.toISOString() } }]);
    expect((await getScheduledAction(db, ACCOUNT, a!.action))!.action.runAt).toBe(runAt.toISOString());
    expect((await jobs(a!.action)).map((job) => job.key)).toContain(`sched:${a!.action}:${runAt.getTime()}`);
    // The original time comes round and does nothing.
    await db.query("update jobs set run_at = now() where key <> $1 and type = 'run-scheduled-action' and payload->>'actionId' = $2", [`sched:${a!.action}:${runAt.getTime()}`, a!.action]);
    await drain();
    expect(await mailbox(db, a!.message)).toMatchObject({ archived: false });
  });

  it("runs now once, however often it is asked, and still honours what would cancel it", async () => {
    await laterRule();
    const [a, b] = await waiting(2);
    const store = createSandboxStore(db, ACCOUNT);
    await store.insert({ ...(await store.get(b!.message))!, id: "reply", kind: "sent", fromEmail: OWNER, toEmail: mail.from, createdAt: inHours(1) });
    const request: ScheduleChange[] = [{ id: a!.action, change: "run_now" }, { id: b!.action, change: "run_now" }];
    expect((await changeScheduled(db, ACCOUNT, request)).map((r) => r.outcome)).toEqual(["running", "running"]);
    expect((await changeScheduled(db, ACCOUNT, request)).map((r) => r.outcome)).toEqual(["already_running", "already_running"]);
    await drain();
    expect(await mailbox(db, a!.message)).toMatchObject({ archived: true });
    expect(await mailbox(db, b!.message)).toMatchObject({ archived: false });
    expect((await changeScheduled(db, ACCOUNT, request)).map((r) => [r.ok, r.outcome])).toEqual([[true, "already_running"], [false, "not_scheduled"]]);
    expect((await events(a!.action)).map((e) => e.kind)).toEqual(["run_now_requested"]);

    const history = await listScheduledHistory(db, ACCOUNT);
    expect(history.items.map((item) => [item.id, item.status]).sort()).toEqual([[a!.action, "applied"], [b!.action, "cancelled"]].sort());
    expect((await listScheduledHistory(db, ACCOUNT, { outcome: "cancelled" })).items).toMatchObject([{ id: b!.action, reason: `Cancelled: ${OWNER} replied` }]);
  });

  it("revives an overdue action whose job is gone", async () => {
    await laterRule();
    const [a] = await waiting(1);
    await db.query("update actions_log set run_at = now() - interval '1 day'");
    await db.query("update jobs set status = 'done' where type = 'run-scheduled-action'"); // it came due while the mailbox was paused
    expect(await changeScheduled(db, ACCOUNT, [{ id: a!.action, change: "run_now" }])).toMatchObject([{ outcome: "running" }]);
    await drain();
    expect(await mailbox(db, a!.message)).toMatchObject({ archived: true });
  });
});

describe("a mailbox that is disconnected when an action comes due", () => {
  it("runs the action once the mailbox is back instead of forgetting it", async () => {
    await laterRule();
    const [a] = await waiting(1);
    await db.query("update mail_accounts set status = 'needs_reconnect'");
    const makeDue = () => Promise.all([db.query("update actions_log set run_at = now() - interval '1 second' where status = 'scheduled'"), db.query("update jobs set run_at = now() where type = 'run-scheduled-action' and status = 'queued'")]);
    await makeDue();
    await drain();
    expect((await actionsFor(db, a!.message))[0].status).toBe("scheduled");
    await db.query("update mail_accounts set status = 'active'");
    await makeDue(); // an hour later
    await drain();
    expect(await mailbox(db, a!.message)).toMatchObject({ archived: true });
  });
});

describe("cancelling while the worker is running it", () => {
  it("lets exactly one of the two win", async () => {
    await laterRule();
    const all = await waiting(12);
    await db.query("update actions_log set run_at = now() - interval '1 second' where status = 'scheduled'");
    const outcomes = await Promise.all(all.map(async ({ message, action }, index) => {
      const cancel = async () => { if (index % 3) await new Promise((r) => setTimeout(r, index)); return (await changeScheduled(db, ACCOUNT, [{ id: action, change: "cancel" }]))[0]!; };
      const [, result] = await Promise.all([runScheduledAction(engine(), { actionId: action }), cancel()]);
      return { result, archived: (await mailbox(db, message))!.archived, status: (await actionsFor(db, message))[0].status };
    }));
    for (const { result, archived, status } of outcomes) {
      expect([result.ok, archived, status]).toEqual(result.ok ? [true, false, "cancelled"] : [false, true, "applied"]);
    }
  });

  it("sends once when two jobs for the same action run side by side", async () => {
    await laterRule({ trustLevel: "auto_all", actions: [{ type: "forward", params: { to: "books@mycompany.com" }, delayMinutes: 60 }] });
    const all = await waiting(6);
    await db.query("update actions_log set run_at = now() - interval '1 second'");
    let calls = 0;
    const slow = (provider: MailProvider): MailProvider => Object.assign(Object.create(provider), {
      forward: async (...args: [string, string]) => { calls++; await new Promise((r) => setTimeout(r, 30)); return provider.forward(...args); },
    });
    await Promise.all(all.flatMap(({ action }) => [0, 0, 5, 15].map(async (wait) => { await new Promise((r) => setTimeout(r, wait)); await runScheduledAction(engine(slow), { actionId: action }); })));
    expect(calls).toBe(6);
    expect(await sent(db)).toHaveLength(6);
    for (const { message } of all) expect((await actionsFor(db, message))[0].status).toBe("applied");
  });
});

describe("reading scheduled actions", () => {
  it("pages through what is waiting, soonest first, and finds a month's actions whatever became of them", async () => {
    await laterRule();
    const all = await waiting(5);
    for (const [index, { action }] of all.entries()) await changeScheduled(db, ACCOUNT, [{ id: action, change: "reschedule", runAt: inHours(10 - index) }]);
    await foreignAction();
    const first = await listScheduled(db, ACCOUNT, { limit: 2 });
    const second = await listScheduled(db, ACCOUNT, { limit: 2, cursor: first.nextCursor });
    const third = await listScheduled(db, ACCOUNT, { limit: 2, cursor: second.nextCursor });
    expect([...first.items, ...second.items, ...third.items].map((item) => item.id)).toEqual([...all].reverse().map((item) => item.action));
    expect(third.nextCursor).toBeNull();
    expect(first.items[0]).toMatchObject({ ruleName: "Later", cancelIf: ["replied"], subject: mail.subject, delayMinutes: 2880, endedAt: null });

    await changeScheduled(db, ACCOUNT, [{ id: all[0]!.action, change: "cancel" }]);
    expect((await listScheduledBetween(db, ACCOUNT, new Date(), inHours(24))).map((item) => item.status).sort()).toEqual(["cancelled", "scheduled", "scheduled", "scheduled", "scheduled"]);
    expect(await getScheduledAction(db, ACCOUNT, "act_o")).toBeNull();
    // Work set for later is not "in progress".
    expect((await activityCounts(db, ACCOUNT)).running).toBe(0);
  });

  it("stores the approval's time exactly as its job has it, so the job is never a moment early", async () => {
    await laterRule({ trustLevel: "suggest" });
    const [a] = await waiting(1);
    expect(await approveAction(db, a!.action)).toBe(true);
    const [row] = await db.query("select a.run_at = j.run_at as same from actions_log a join jobs j on j.payload->>'actionId' = a.id where a.id = $1 and j.type = 'run-scheduled-action'", [a!.action]);
    expect(row.same).toBe(true);
  });
});

describe("several rules in Activity and Review", () => {
  it("finds an email by any of its rules and says which rule asked for what", async () => {
    const one = await addRule(db, { name: "One", position: 0, continueMatching: true, conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "A" } }] });
    const two = await addRule(db, { name: "Two", position: 1, continueMatching: true, conditions: { from: "@shop.test" }, trustLevel: "suggest", actions: [{ type: "label", params: { label: "A" } }, { type: "star", delayMinutes: 60 }] });
    const ai = await addRule(db, { name: "Judged", position: 2, instructions: "Shops", actions: [{ type: "mark_read" }] });
    const id = await deliver(db, mail);
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner({ classify: async () => ({ ruleId: ai, confidence: 0.9, reason: "A shop" }) }))), { backoffSeconds: 0 });
    const decision = await decisionFor(db, id);

    for (const rule of [one, two, ai]) expect((await listActivity(db, ACCOUNT, { rule })).rows.map((row) => row.id), rule).toEqual([decision.id]);
    expect((await listActivity(db, ACCOUNT, { source: "model" })).rows).toHaveLength(1);
    expect((await listActivity(db, ACCOUNT, { rule: ai, source: "model" })).rows).toHaveLength(1);
    expect((await listActivity(db, ACCOUNT, { rule: one, source: "model" })).rows).toHaveLength(0); // that rule matched by a fixed condition
    expect((await listActivity(db, ACCOUNT, { rule: "none" })).rows).toHaveLength(0);
    const [row] = (await listActivity(db, ACCOUNT)).rows;
    expect(row!.matches.map((match) => [match.rule_name, match.source])).toEqual([["One", "static"], ["Two", "static"], ["Judged", "model"]]);
    expect(row!.actions.map((action) => [action.type, action.rule_name, action.status])).toEqual([["label", "One", "applied"], ["label", "Two", "skipped"], ["star", "Two", "awaiting_approval"], ["mark_read", "Judged", "applied"]]);

    const detail = (await getDecisionDetail(db, ACCOUNT, decision.id))!;
    expect(detail.matches.map((match) => match.rule_name)).toEqual(["One", "Two", "Judged"]);
    expect(detail.actions[1]).toMatchObject({ rule_name: "Two", status: "skipped", policy_reason: "An earlier action already does this" });
    // Review names the rule that asked, not the first one that matched.
    expect(await listReviewItems(db, ACCOUNT)).toMatchObject([{ rule_id: two, rule_name: "Two", source: "static", other_rules: ["One", "Judged"], delay_minutes: 60 }]);

    // An email whose rule was deleted was still matched by a rule.
    await db.query("delete from rules");
    expect((await listActivity(db, ACCOUNT, { rule: "none" })).rows).toHaveLength(0);
  });
});
