import { listScheduled, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as activity } from "@/app/api/activity/route";
import { POST as bulk } from "@/app/api/scheduled/bulk/route";
import { addMonths, monthWeeks, moveDay } from "@/components/scheduled/month";
import { dayLabel, describeDelay, describePlan, groupByDay } from "@/components/scheduled/text";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, actionRow, addAction, addRule, addScheduled, call, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("POST /api/scheduled/bulk", () => {
  it("refuses a body it cannot read", async () => {
    for (const body of [{}, { items: [] }, { items: [{ id: "a", change: "delete" }] }, { items: [{ id: "a", change: "reschedule" }] }, { items: [{ id: "a", change: "reschedule", runAt: "tomorrow" }] }, { items: Array.from({ length: 201 }, (_, i) => ({ id: `a${i}`, change: "cancel" })) }])
      expect((await call(bulk, { body })).status).toBe(400);
    expect((await call(bulk, { raw: "{" })).status).toBe(400);
    expect((await call(bulk, { as: "nobody", body: { items: [{ id: "a", change: "cancel" }] } })).status).toBe(401);
  });

  it("changes the account's own actions and says what became of each", async () => {
    const a = await addScheduled(db, ACCOUNT);
    const b = await addScheduled(db, ACCOUNT);
    const theirs = await addScheduled(db, OTHER);
    const waiting = await addAction(db, ACCOUNT);
    const runAt = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const body = { items: [{ id: a.actionId, change: "cancel" }, { id: b.actionId, change: "reschedule", runAt }, { id: theirs.actionId, change: "cancel" }, { id: waiting.actionId, change: "run_now" }] };
    const result = await call(bulk, { body });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: false, done: 2, failed: 2 });
    expect(result.json.results.map((entry: any) => entry.outcome)).toEqual(["cancelled", "rescheduled", "not_found", "not_scheduled"]);
    expect((await actionRow(db, b.actionId)).run_at.toISOString()).toBe(runAt);
    expect((await actionRow(db, theirs.actionId)).status).toBe("scheduled");
    expect((await actionRow(db, waiting.actionId)).status).toBe("awaiting_approval"); // running now must not skip the approval
    expect((await call(bulk, { body })).json.results.map((entry: any) => entry.outcome)).toEqual(["already_cancelled", "unchanged", "not_found", "not_scheduled"]);
    expect((await listScheduled(db, ACCOUNT)).items.map((item) => item.id)).toEqual([b.actionId]);
  });

  it("is counted in the sidebar, for this account only", async () => {
    await addScheduled(db, ACCOUNT);
    await addScheduled(db, OTHER);
    await addAction(db, ACCOUNT);
    expect((await navBadges(ACCOUNT, db)).scheduled).toEqual({ count: 1, label: "actions waiting to run", tone: "info" });
  });
});

describe("GET /api/activity by rule", () => {
  it("finds an email by a rule that was not its first", async () => {
    const [first, second] = [await addRule(db, ACCOUNT, "First"), await addRule(db, ACCOUNT, "Second")];
    const { decisionId } = await addAction(db, ACCOUNT);
    await db.query("update decisions set rule_id = $2, rule_name = 'First', source = 'static' where id = $1", [decisionId, first]);
    await db.query("insert into decision_rules (decision_id, position, rule_id, rule_name, source, reason) values ($1, 0, $2, 'First', 'static', 'r'), ($1, 1, $3, 'Second', 'model', 'r')", [decisionId, first, second]);
    const result = await call(activity, { url: `/api/activity?rule=${second}` });
    expect(result.json.rows.map((row: any) => [row.id, row.matches.map((match: any) => match.rule_name)])).toEqual([[decisionId, ["First", "Second"]]]);
  });
});

describe("words and calendar sums", () => {
  it("says how long and unless what", () => {
    expect([describeDelay(2880), describeDelay(1500), describeDelay(61), describeDelay(45)]).toEqual(["2 days", "1 day and 1 hour", "1 hour and 1 minute", "45 minutes"]);
    expect(describePlan(2880, ["replied"], "Would run")).toBe("Would run in 2 days unless you reply");
    expect(describePlan(60, [])).toBe("Runs in 1 hour");
    expect(dayLabel("2027-01-01", "2026-12-31")).toBe("Tomorrow");
  });

  it("puts a time on the right day of the reader's time zone", () => {
    const at = "2026-12-31T23:30:00Z";
    expect(groupByDay([at], (value) => value, "UTC")[0]!.day).toBe("2026-12-31");
    expect(groupByDay([at], (value) => value, "Europe/Berlin")[0]!.day).toBe("2027-01-01");
  });

  it("covers a month in whole weeks and moves by key across its edges", () => {
    const weeks = monthWeeks("2027-02"); // starts on a Monday and is exactly four weeks long
    expect([weeks.length, weeks[0]![0], weeks.at(-1)!.at(-1)]).toEqual([4, "2027-02-01", "2027-02-28"]);
    expect(monthWeeks("2026-12").flat()).toHaveLength(35);
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(["ArrowRight", "ArrowDown", "Home", "End", "PageDown", "PageUp", "a"].map((key) => moveDay("2027-01-31", key))).toEqual(["2027-02-01", "2027-02-07", "2027-01-25", "2027-01-31", "2027-02-28", "2026-12-31", null]);
  });
});
