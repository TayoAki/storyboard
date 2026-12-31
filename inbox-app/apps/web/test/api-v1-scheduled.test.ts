import { getDecisionDetail, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as decision } from "@/app/api/v1/activity/[id]/route";
import { POST as cancel } from "@/app/api/v1/scheduled/[id]/cancel/route";
import { POST as reschedule } from "@/app/api/v1/scheduled/[id]/reschedule/route";
import { GET as list } from "@/app/api/v1/scheduled/route";
import { api, errorCode, makeKey } from "./api-v1-helpers";
import { ACCOUNT, actionRow, addAction, addRule, addScheduled, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

describe("scheduled actions over the API", () => {
  it("lists only the account's own, soonest first, a page at a time", async () => {
    const { token } = await makeKey(db);
    const late = await addScheduled(db, ACCOUNT, { runAt: inDays(3) });
    const soon = await addScheduled(db, ACCOUNT, { runAt: inDays(1) });
    await addScheduled(db, OTHER);
    const first = await api(list, token, { url: "/api/v1/scheduled?limit=1" });
    expect(first.json).toMatchObject({ hasMore: true, data: [{ id: soon.actionId, cancelIf: ["replied"], delayMinutes: 1440, runAt: soon.runAt.toISOString() }] });
    const second = await api(list, token, { url: `/api/v1/scheduled?limit=1&cursor=${first.json.nextCursor}` });
    expect(second.json).toMatchObject({ hasMore: false, data: [{ id: late.actionId }] });
    expect(errorCode(await api(list, token, { url: "/api/v1/scheduled?cursor=nonsense" }))).toBe("invalid_cursor");
  });

  it("cancels once, names the key in the timeline, and refuses what is not scheduled or not the account's", async () => {
    const key = await makeKey(db);
    const mine = await addScheduled(db, ACCOUNT);
    const theirs = await addScheduled(db, OTHER);
    const waiting = await addAction(db, ACCOUNT);
    expect((await api(cancel, key.token, { method: "POST", params: { id: mine.actionId } })).json.data).toEqual({ id: mine.actionId, outcome: "cancelled" });
    expect((await api(cancel, key.token, { method: "POST", params: { id: mine.actionId } })).json.data.outcome).toBe("already_cancelled");
    expect(errorCode(await api(cancel, key.token, { method: "POST", params: { id: theirs.actionId } }))).toBe("not_found");
    expect(errorCode(await api(cancel, key.token, { method: "POST", params: { id: waiting.actionId } }))).toBe("not_scheduled");
    expect((await actionRow(db, theirs.actionId)).status).toBe("scheduled");
    const events = (await getDecisionDetail(db, ACCOUNT, mine.decisionId))!.events;
    expect(events).toMatchObject([{ kind: "schedule_cancelled", actor: "API key “Test key”", detail: { apiKeyId: key.id } }]);
    expect((await db.query("select api_key_id from action_events"))[0].api_key_id).toBe(key.id);
  });

  it("moves an action to a time ahead, and refuses the past, the far future and a bad time", async () => {
    const { token } = await makeKey(db);
    const { actionId } = await addScheduled(db, ACCOUNT);
    const runAt = inDays(10).toISOString();
    expect((await api(reschedule, token, { params: { id: actionId }, body: { runAt } })).json.data).toEqual({ id: actionId, outcome: "rescheduled", runAt });
    for (const bad of [inDays(-1).toISOString(), inDays(91).toISOString(), "tomorrow"]) expect(errorCode(await api(reschedule, token, { params: { id: actionId }, body: { runAt: bad } })), bad).toBe("validation_failed");
    expect((await actionRow(db, actionId)).run_at.toISOString()).toBe(runAt);
  });

  it("gives a decision all its rules, and each action the rule that asked and its time", async () => {
    const { token } = await makeKey(db);
    const rule = await addRule(db, ACCOUNT, "Second");
    const made = await addScheduled(db, ACCOUNT, { ruleId: rule, ruleName: "Second" });
    await db.query("insert into decision_rules (decision_id, position, rule_name, source, reason, confidence) values ($1, 0, 'First', 'static', 'r', 1)", [made.decisionId]);
    await db.query("insert into decision_rules (decision_id, position, rule_id, rule_name, source, reason, confidence) values ($1, 1, $2, 'Second', 'model', 'r', 0.5)", [made.decisionId, rule]);
    const { data } = (await api(decision, token, { params: { id: made.decisionId } })).json;
    expect(data.matches).toEqual([{ ruleId: null, ruleName: "First", source: "static", reason: "r", confidence: 1, origin: null }, { ruleId: rule, ruleName: "Second", source: "model", reason: "r", confidence: 0.5, origin: null }]);
    expect(data.actions).toMatchObject([{ ruleId: rule, ruleName: "Second", runAt: made.runAt.toISOString() }]);
  });
});
