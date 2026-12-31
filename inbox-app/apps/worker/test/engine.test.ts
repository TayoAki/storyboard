import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSandboxStore, approveAction, cancelScheduledAction, requestUndo, rescheduleAction, ruleStats, runUntilEmpty, updateAccountSettings, type Db } from "@app/db";
import { registerAction } from "../src/hooks";
import { ACCOUNT, OWNER, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, mailbox, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = (planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const label = (name: string) => ({ type: "label" as const, params: { label: name } });
const mail = { from: "billing@shop.test", subject: "Your receipt", body: "Thanks" };
/** Make a delayed action due, as time passing would. */
async function due() {
  await db.query("update actions_log set run_at = now() - interval '1 second' where status = 'scheduled'");
  await db.query("update jobs set run_at = now() where type = 'run-scheduled-action' and status = 'queued'");
}
const rulesOf = (messageId: string) =>
  db.query("select r.rule_name, r.source from decision_rules r join decisions d on d.id = r.decision_id where d.message_id = $1 order by r.position", [messageId]);

describe("several rules on one email", () => {
  it("stops at the first match unless that rule lets others match too", async () => {
    await addRule(db, { name: "A", position: 0, conditions: { subject: "receipt" }, actions: [label("A")] });
    await addRule(db, { name: "B", position: 1, conditions: { from: "@shop.test" }, actions: [label("B")] });
    const first = await deliver(db, mail);
    await drain();
    expect((await mailbox(db, first))!.labels).toEqual(["A"]);

    await db.query("update rules set continue_matching = true where name = 'A'");
    const second = await deliver(db, mail);
    await drain();
    expect((await mailbox(db, second))!.labels).toEqual(["A", "B"]);
    expect(await rulesOf(second)).toEqual([{ rule_name: "A", source: "static" }, { rule_name: "B", source: "static" }]);
    expect((await actionsFor(db, second)).map((a) => a.rule_name)).toEqual(["A", "B"]);
    const stats = await ruleStats(db, ACCOUNT);
    expect(Object.values(stats).map((s) => s.matches).sort()).toEqual([1, 2]);
  });

  it("judges each action by the trust level of its own rule", async () => {
    await addRule(db, { name: "Trusted", position: 0, continueMatching: true, trustLevel: "auto_all", conditions: { subject: "receipt" }, actions: [label("T")] });
    await addRule(db, { name: "Careful", position: 1, trustLevel: "suggest", conditions: { subject: "receipt" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" } }] });
    const id = await deliver(db, mail);
    await drain();
    expect((await actionsFor(db, id)).map((a) => [a.type, a.status])).toEqual([["label", "applied"], ["forward", "awaiting_approval"]]);
    expect(await sent(db)).toHaveLength(0);
  });

  it("records duplicates and contradictions as skipped, with the reason", async () => {
    await addRule(db, { name: "A", position: 0, continueMatching: true, conditions: { subject: "receipt" }, actions: [label("Money"), { type: "archive" }] });
    await addRule(db, { name: "B", position: 1, conditions: { subject: "receipt" }, actions: [label("Money"), { type: "mark_spam" }] });
    const id = await deliver(db, mail);
    await drain();
    expect((await actionsFor(db, id)).map((a) => [a.type, a.status, a.policy_reason])).toEqual([
      ["label", "applied", "Reversible action"],
      ["archive", "applied", "Reversible action"],
      ["label", "skipped", "An earlier action already does this"],
      ["mark_spam", "skipped", "An earlier action already files this email"],
    ]);
  });

  it("combines fixed and AI rules, and never accepts a rule the model was not shown", async () => {
    await addRule(db, { id: "fixed", name: "Fixed", position: 0, continueMatching: true, conditions: { subject: "receipt" }, actions: [label("Fixed")] });
    await addRule(db, { id: "ai1", name: "AI one", position: 1, continueMatching: true, instructions: "Shops", actions: [label("One")] });
    await addRule(db, { id: "ai2", name: "AI two", position: 2, instructions: "Payments", actions: [label("Two")] });
    const planner = fakePlanner({
      classify: async () => ({
        ruleId: "ai1", confidence: 0.9, reason: "Shop",
        also: [{ ruleId: "ai2", confidence: 0.3, reason: "Maybe" }, { ruleId: "made-up", confidence: 1, reason: "No" }],
      }),
    });
    const id = await deliver(db, mail);
    await drain(planner);
    expect(planner.calls).toEqual(["classify"]);
    // The unsure extra match waits for approval on its own; the others run.
    expect((await actionsFor(db, id)).map((a) => [a.rule_name, a.status])).toEqual([["Fixed", "applied"], ["AI one", "applied"], ["AI two", "awaiting_approval"]]);
  });

  it("does not call the model when a fixed rule ends the search and nothing above it allows more", async () => {
    await addRule(db, { name: "AI", position: 0, instructions: "Shops", actions: [label("AI")] });
    await addRule(db, { name: "Fixed", position: 1, conditions: { subject: "receipt" }, actions: [label("Fixed")] });
    const id = await deliver(db, mail);
    await drain(); // fakePlanner throws if classify is called
    expect((await mailbox(db, id))!.labels).toEqual(["Fixed"]);
  });

  it("keeps fixed matches when the AI budget is used up", async () => {
    await addRule(db, { name: "Fixed", position: 0, continueMatching: true, conditions: { subject: "receipt" }, actions: [label("Fixed")] });
    await addRule(db, { name: "AI", position: 1, instructions: "Shops", actions: [label("AI")] });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, tokens_in) values ('spent', $1, 'spent', 't', 'a@b.test', 's', 'r', 'no_match', 5000)", [ACCOUNT]);
    const id = await deliver(db, mail);
    await drain();
    expect((await mailbox(db, id))!.labels).toEqual(["Fixed"]);
  });
});

describe("conditions", () => {
  it("lets an exception beat 'any' conditions and learned patterns", async () => {
    const ruleId = await addRule(db, { name: "Shop", matchMode: "any", conditions: { from: "@shop.test", notSubject: "refund" }, actions: [label("Shop")] });
    await db.query("insert into sender_patterns (id, mail_account_id, rule_id, field, value) values ('p', $1, $2, 'from', '@shop.test')", [ACCOUNT, ruleId]);
    const kept = await deliver(db, { ...mail, subject: "Your refund" });
    const taken = await deliver(db, mail);
    await drain();
    expect(await decisionFor(db, kept)).toMatchObject({ status: "no_match" });
    expect((await mailbox(db, taken))!.labels).toEqual(["Shop"]);
  });

  it("tells list mail from personal mail by its headers, not its words", async () => {
    await addRule(db, { name: "Lists", conditions: { mailType: "bulk" }, actions: [label("List")] });
    const list = await deliver(db, { ...mail, headers: { "List-Id": "<news.shop.test>" } });
    const person = await deliver(db, { ...mail, body: "unsubscribe newsletter list" });
    await drain();
    expect((await mailbox(db, list))!.labels).toEqual(["List"]);
    expect(await decisionFor(db, person)).toMatchObject({ status: "no_match" });
  });
});

describe("folders and spam", () => {
  it("files in a folder and marks spam, and undo restores exactly what was there", async () => {
    await addRule(db, { name: "Folder", conditions: { subject: "receipt" }, actions: [{ type: "move_folder", params: { folder: "Receipts" } }] });
    await addRule(db, { name: "Spam", conditions: { subject: "prize" }, actions: [{ type: "mark_spam" }] });
    const a = await deliver(db, mail);
    const b = await deliver(db, { ...mail, subject: "You won a prize" });
    await drain();
    expect(await mailbox(db, a)).toMatchObject({ labels: ["Receipts"], archived: true });
    expect(await mailbox(db, b)).toMatchObject({ spam: true });
    for (const id of [a, b]) expect(await requestUndo(db, (await actionsFor(db, id))[0].id)).toBe(true);
    await drain();
    expect(await mailbox(db, a)).toMatchObject({ labels: [], archived: false });
    expect(await mailbox(db, b)).toMatchObject({ spam: false, archived: false });
  });
});

describe("delayed actions", () => {
  const later = (cancelIf: ("replied" | "starred" | "read")[] = []) =>
    addRule(db, { name: "Later", conditions: { subject: "receipt" }, actions: [{ type: "archive", delayMinutes: 2880, cancelIf }] });

  it("waits, then runs once when due", async () => {
    await later();
    const id = await deliver(db, mail);
    await drain();
    expect(await decisionFor(db, id)).toMatchObject({ status: "scheduled" });
    expect(await mailbox(db, id)).toMatchObject({ archived: false });
    await due();
    await drain();
    expect(await mailbox(db, id)).toMatchObject({ archived: true });
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied" });
  });

  it("is cancelled when the user has replied or starred, checked at the time it is due", async () => {
    await later(["replied", "starred"]);
    const replied = await deliver(db, mail);
    const starred = await deliver(db, mail);
    const neither = await deliver(db, mail);
    await drain();
    const store = createSandboxStore(db, ACCOUNT);
    const original = (await store.get(replied))!;
    await store.insert({ ...original, id: "reply", kind: "sent", fromEmail: OWNER, toEmail: mail.from, createdAt: new Date(Date.now() + 1000) });
    await store.update(starred, { starred: true });
    await due();
    await drain();
    expect((await actionsFor(db, replied))[0]).toMatchObject({ status: "cancelled", policy_reason: `Cancelled: ${OWNER} replied` });
    expect((await actionsFor(db, starred))[0]).toMatchObject({ status: "cancelled" });
    expect(await mailbox(db, replied)).toMatchObject({ archived: false });
    expect(await mailbox(db, neither)).toMatchObject({ archived: true });
  });

  it("can be cancelled or moved by the user; the old time then does nothing", async () => {
    await later();
    const cancelled = await deliver(db, mail);
    const moved = await deliver(db, mail);
    await drain();
    expect(await cancelScheduledAction(db, (await actionsFor(db, cancelled))[0].id)).toBe(true);
    const action = (await actionsFor(db, moved))[0];
    await db.query("update jobs set run_at = now() where type = 'run-scheduled-action'"); // the original times come round
    expect(await rescheduleAction(db, action.id, new Date(Date.now() + 3_600_000))).toBe(true);
    await drain();
    expect(await mailbox(db, cancelled)).toMatchObject({ archived: false });
    expect(await mailbox(db, moved)).toMatchObject({ archived: false });
    expect(await rescheduleAction(db, action.id, new Date(0))).toBe(true); // now
    await drain();
    expect(await mailbox(db, moved)).toMatchObject({ archived: true });
    expect(await cancelScheduledAction(db, action.id)).toBe(false);
  });

  it("counts an approved action's delay from the approval", async () => {
    await addRule(db, { name: "Ask", trustLevel: "suggest", conditions: { subject: "receipt" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" }, delayMinutes: 60 }] });
    const id = await deliver(db, mail);
    await drain();
    expect(await approveAction(db, (await actionsFor(db, id))[0].id)).toBe(true);
    await drain();
    expect(await sent(db)).toHaveLength(0);
    expect(await decisionFor(db, id)).toMatchObject({ status: "scheduled" });
    await due();
    await drain();
    expect(await sent(db)).toHaveLength(1);
  });

  it("never sends twice when a delayed send was interrupted", async () => {
    await addRule(db, { name: "Fwd", trustLevel: "auto_all", conditions: { subject: "receipt" }, actions: [{ type: "forward", params: { to: "books@mycompany.com" }, delayMinutes: 60 }] });
    const id = await deliver(db, mail);
    await drain();
    await due();
    await db.query("update actions_log set status = 'executing'"); // the worker died mid-send
    await drain();
    expect(await sent(db)).toHaveLength(0);
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "unknown" });
  });
});

describe("pluggable action types", () => {
  it("runs, undoes and fails cleanly", async () => {
    await addRule(db, { name: "Cat", conditions: { subject: "receipt" }, actions: [{ type: "set_category", params: { category: "Shops" } }] });
    await addRule(db, { name: "Tool", trustLevel: "auto_all", conditions: { subject: "tool" }, actions: [{ type: "call_tool", params: { toolId: "x" } }] });
    const seen: string[] = [];
    registerAction("set_category", {
      run: async ({ params }) => (seen.push(`set ${params.category}`), { undoData: { before: "None" } }),
      undo: async (_ctx, data) => void seen.push(`back to ${data.before}`),
    });
    const id = await deliver(db, mail);
    const tool = await deliver(db, { ...mail, subject: "tool" });
    await drain();
    // A tool call is outbound: even the most trusted rule waits for a person.
    expect((await actionsFor(db, tool))[0]).toMatchObject({ status: "awaiting_approval" });
    expect(await requestUndo(db, (await actionsFor(db, id))[0].id)).toBe(true);
    await drain();
    expect(seen).toEqual(["set Shops", "back to None"]);
    expect((await actionsFor(db, id))[0]).toMatchObject({ status: "undone" });
  });
});
