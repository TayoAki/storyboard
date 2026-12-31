import { factOf, fillReportSample, getAccount, getReportState, storeFacts, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as exportCsv } from "@/app/api/reports/export/[report]/route";
import { PUT as changeGoal } from "@/app/api/reports/goals/[id]/route";
import { POST as addGoal } from "@/app/api/reports/goals/route";
import { DELETE as unsample, POST as sample } from "@/app/api/reports/sample/route";
import { PUT as changeReport } from "@/app/api/reports/saved/[id]/route";
import { POST as sendNow } from "@/app/api/reports/saved/[id]/send-now/route";
import { POST as addReport } from "@/app/api/reports/saved/route";
import { POST as scan } from "@/app/api/reports/scan/route";
import { DELETE as turnOff, PUT as saveHours } from "@/app/api/reports/settings/route";
import { ACCOUNT, call, jobsOfType, OTHER, OWNER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const start = () => call(scan, { body: { action: "start", back: "all" } });
const HOURS = { useWorkingHours: true, days: [1, 2], start: "09:00", end: "17:00" };
const GOAL = { kind: "reply_within", name: "Quick", targetMinutes: 60, targetPercent: 90, workingHours: false, scope: "everyone", scopeValue: null };
const REPORT = { name: "Mondays", period: "last_week", sections: ["volume"], schedule: { every: "week", weekday: 1, monthDay: 1, time: "08:00" } };
/** Emails as facts, for one account. */
const store = (account: string, owner: string, ...from: string[]) =>
  db.tx((tx) => storeFacts(tx, account, from.map((email, i) => factOf({ id: `${account}${i}`, threadId: `${account}t${i}`, from: { email, name: '=HYPERLINK("x")' }, to: [owner], subject: "Secret", bodyText: "Secret", receivedAt: new Date(Date.now() - (i + 1) * 3600_000), isOutbound: false, authPass: true }, owner))));

describe("reading", () => {
  it("starts once, and refuses what it does not understand", async () => {
    expect((await call(scan, { raw: "nonsense" })).status).toBe(400);
    expect((await call(scan, { body: { action: "start", back: "forever" } })).status).toBe(400);
    expect((await call(scan, { body: { action: "update" } })).status).toBe(409); // off
    expect((await start()).status).toBe(200);
    expect(await start()).toMatchObject({ status: 409, json: { error: "Your mail is being read already." } });
    expect(await jobsOfType(db, "reports-pass")).toHaveLength(1);
    expect((await call(scan, { body: { action: "stop" } })).status).toBe(200);
    expect((await call(scan, { as: "nobody", body: { action: "stop" } })).status).toBe(401);
    expect(await getReportState(db, OTHER)).toBeNull();
  });
  it("needs a connected mailbox", async () => {
    await db.query("update mail_accounts set status = 'disconnected' where id = $1", [ACCOUNT]);
    expect((await start()).status).toBe(409);
  });
});

describe("settings", () => {
  it("checks working hours and saves them", async () => {
    expect((await call(saveHours, { method: "PUT", body: HOURS })).status).toBe(400); // off
    await start();
    expect((await call(saveHours, { method: "PUT", body: { ...HOURS, end: "08:00" } })).json.error).toMatch(/later/);
    expect((await call(saveHours, { method: "PUT", body: { ...HOURS, days: [] } })).status).toBe(400);
    expect((await call(saveHours, { method: "PUT", body: HOURS })).status).toBe(200);
    expect(await getReportState(db, ACCOUNT)).toMatchObject({ useWorkingHours: true, hours: { days: [1, 2] } });
  });
  it("turning off deletes this mailbox's facts and nobody else's", async () => {
    await start();
    await call(scan, { as: "other", body: { action: "start", back: "all" } });
    await store(ACCOUNT, OWNER, "ann@acme.test");
    await store(OTHER, "them@elsewhere.test", "bob@acme.test");
    expect((await call(turnOff, { method: "DELETE" })).status).toBe(200);
    expect(await db.query("select mail_account_id from mail_facts")).toEqual([{ mail_account_id: OTHER }]);
    expect(await getReportState(db, OTHER)).not.toBeNull();
  });
});

describe("goals and saved reports", () => {
  it("accepts a proper goal and says what is wrong with others", async () => {
    expect((await call(addGoal, { body: { ...GOAL, targetPercent: 120 } })).status).toBe(400);
    expect((await call(addGoal, { body: { ...GOAL, scope: "person", scopeValue: "nobody" } })).json.error).toMatch(/email address/);
    expect((await call(addGoal, { body: { ...GOAL, scope: "company", scopeValue: "a b" } })).json.error).toMatch(/domain/);
    const made = await call(addGoal, { body: { ...GOAL, scope: "company", scopeValue: "@Acme.test" } });
    expect(await db.query("select scope_value from report_goals")).toEqual([{ scope_value: "acme.test" }]);
    expect((await call(changeGoal, { method: "PUT", params: { id: made.json.id }, body: { kind: "inbox_below", name: "x", targetCount: 3 } })).status).toBe(404); // the kind is fixed
    expect((await call(changeGoal, { method: "PUT", params: { id: made.json.id }, body: GOAL })).status).toBe(200);
  });
  it("a report has no recipient, and its schedule makes one job", async () => {
    await start();
    expect((await call(addReport, { body: { ...REPORT, recipient: "someone@evil.test" } })).status).toBe(400);
    expect((await call(addReport, { body: { ...REPORT, sections: [] } })).status).toBe(400);
    const made = await call(addReport, { body: REPORT });
    expect(made.status).toBe(200);
    expect(await call(addReport, { body: { ...REPORT, name: "MONDAYS" } })).toMatchObject({ status: 409 });
    expect(await jobsOfType(db, "reports-send")).toHaveLength(1);
    await call(changeReport, { method: "PUT", params: { id: made.json.id }, body: { ...REPORT, schedule: { ...REPORT.schedule, every: "off" } } });
    expect(await jobsOfType(db, "reports-send")).toHaveLength(0);
    expect((await call(sendNow, { method: "POST", params: { id: made.json.id } })).status).toBe(200);
    expect((await call(sendNow, { method: "POST", params: { id: made.json.id } })).status).toBe(409);
    expect(await db.query("select recipient from report_sends")).toEqual([{ recipient: OWNER }]);
  });
});

describe("CSV", () => {
  const get = (report: string, query = "", as: "web" | "other" | "nobody" = "web") => call(exportCsv, { as, url: `/api/reports/export/${report}?period=last_30${query}`, params: { report } });
  it("is safe to open, and holds only the caller's own mail", async () => {
    expect((await get("people")).status).toBe(409); // off
    await start();
    await call(scan, { as: "other", body: { action: "start", back: "all" } });
    await db.query("update report_state set complete_all = true");
    await store(ACCOUNT, OWNER, "ann@acme.test", "+1@acme.test");
    await store(OTHER, "them@elsewhere.test", "bob@private.test");
    const mine = await get("people");
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-disposition")).toMatch(/^attachment; filename="people-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv"$/);
    expect(mine.text).toContain(`ann@acme.test,"'=HYPERLINK(""x"")",1,0`);
    expect(mine.text).toContain("'+1@acme.test");
    expect(mine.text).not.toMatch(/private|Secret/);
    expect((await get("person", "&of=bob@private.test")).status).toBe(404);
    expect((await get("person", "&of=ann@acme.test")).status).toBe(200);
    expect((await get("company", "&of=private.test")).status).toBe(404);
    for (const name of ["nothing", "constructor", "__proto__"]) expect((await get(name)).status).toBe(404);
    expect((await get("people", "", "nobody")).status).toBe(401);
    for (const name of ["overview", "volume", "busy", "replies", "received", "waiting", "companies", "conversations", "categories", "subscriptions", "attachments", "inbox", "weeks", "months"]) {
      const result = await get(name);
      expect([name, result.status]).toEqual([name, 200]);
      expect(result.text).not.toMatch(/NaN|undefined|Secret|private/);
    }
  });
});

describe("sample data", () => {
  it("is for sandbox mailboxes only, is added once and can be taken out", async () => {
    expect((await call(sample, { method: "POST" })).status).toBe(200);
    expect((await call(sample, { method: "POST" })).status).toBe(409);
    const [n] = await db.query("select count(*)::int as n from sandbox_messages where mail_account_id = $1", [ACCOUNT]);
    expect(n.n).toBeGreaterThan(500);
    expect((await call(sample, { as: "other", method: "POST" })).status).toBe(200); // ids do not clash between mailboxes
    expect((await call(unsample, { method: "DELETE" })).status).toBe(200);
    expect(await db.query("select 1 from sandbox_messages where mail_account_id = $1", [ACCOUNT])).toEqual([]);
    expect((await db.query("select 1 from sandbox_messages where mail_account_id = $1 limit 1", [OTHER]))).toHaveLength(1);
    expect((await call(unsample, { method: "DELETE" })).status).toBe(409);
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect(await fillReportSample(db, (await getAccount(db, ACCOUNT))!)).toMatchObject({ ok: false });
  });
});
