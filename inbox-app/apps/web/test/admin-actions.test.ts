import { adminQuery, currentAnnouncements, flagOn, listAdminLog, listFlags, lookAtCustomer, mailboxPause, openCustomer, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as announcements from "@/app/api/admin/announcements/route";
import * as announcement from "@/app/api/admin/announcements/[id]/route";
import * as flag from "@/app/api/admin/flags/[key]/route";
import * as incidents from "@/app/api/admin/incidents/route";
import * as notes from "@/app/api/admin/incidents/[id]/notes/route";
import * as retry from "@/app/api/admin/jobs/[id]/retry/route";
import * as logExport from "@/app/api/admin/log/export/route";
import * as pause from "@/app/api/admin/mailboxes/[id]/pause/route";
import * as prices from "@/app/api/admin/prices/route";
import * as sample from "@/app/api/admin/sample/route";
import * as views from "@/app/api/admin/views/route";
import { ACCOUNT, call, OTHER, OWNER, reset, setupDb } from "./helpers";

/** What an operator can change: each once, with a reason, in the log, and harmless when pressed twice. */
let db: Db;
beforeAll(async () => { db = await setupDb(); process.env.ADMIN_EMAILS = OWNER; });
let since = "0";
beforeEach(async () => {
  await reset(db);
  await db.query("delete from admin_flags; delete from admin_announcements; delete from admin_incidents; delete from admin_model_prices;");
  since = (await db.query("select coalesce(max(id), 0)::text as id from admin_log"))[0].id;
});
afterAll(async () => { delete process.env.ADMIN_EMAILS; await db.close(); });
const logged = async () => (await listAdminLog(db, { limit: 500 })).filter((entry) => BigInt(entry.id) > BigInt(since)).reverse();
const reason = "Support request 12";
const id = "11111111-2222-3333-4444-555555555555";
const deadJob = async (type = "categories-run", payload: object = { accountId: ACCOUNT }) =>
  (await db.query("insert into jobs (type, key, payload, status, attempts, max_attempts, finished_at, last_error) values ($1, 'k:' || gen_random_uuid(), $2, 'dead', 5, 5, now(), 'boom') returning id::text", [type, JSON.stringify(payload)]))[0].id as string;

describe("the log", () => {
  it("cannot be changed or emptied, not even by the app's own database user", async () => {
    await call(views.POST, { body: { kind: "mailbox", id: ACCOUNT, reason } });
    for (const sql of ["update admin_log set reason = 'something else'", "delete from admin_log", "truncate admin_log"]) await expect(db.query(sql), sql).rejects.toThrow(/only be added to/);
    expect((await logged()).map((entry) => [entry.operator_email, entry.action, entry.target_id, entry.reason])).toEqual([[OWNER, "customer_opened", ACCOUNT, reason]]);
  });
  it("outlives the customer and the operator it names", async () => {
    await call(views.POST, { body: { kind: "mailbox", id: ACCOUNT, reason } });
    await db.query("delete from users");
    expect(await logged()).toHaveLength(1);
  });
  it("takes nothing without a reason: every change is refused and nothing happens", async () => {
    const job = await deadJob();
    const when = { startsAt: null, endsAt: null };
    const attempts: [any, string, any, any][] = [
      [views.POST, "POST", {}, { kind: "mailbox", id: ACCOUNT }], [retry.POST, "POST", { id: job }, {}], [pause.POST, "POST", { id: ACCOUNT }, { message: "Paused" }], [pause.DELETE, "DELETE", { id: ACCOUNT }, {}],
      [flag.PUT, "PUT", { key: "service-announcements" }, { enabled: false, rollout: 0, targets: [] }], [flag.DELETE, "DELETE", { key: "service-announcements" }, {}],
      [announcements.POST, "POST", {}, { id, title: "T", body: "B", tone: "info", ...when }], [announcement.PUT, "PUT", { id }, { title: "T", body: "B", tone: "info", ...when }], [announcement.DELETE, "DELETE", { id }, {}],
      [prices.PUT, "PUT", {}, { model: "m", inputPerMillion: 1, outputPerMillion: 1 }], [prices.DELETE, "DELETE", {}, { model: "m" }],
    ];
    for (const [handler, method, params, body] of attempts) for (const why of [undefined, "", "  ab  "]) {
      const result = await call(handler, { method, params, body: { ...body, reason: why } });
      expect([result.status, result.json.error], `${method} ${JSON.stringify(params)}`).toEqual([400, expect.stringMatching(/Say why/)]);
    }
    expect(await logged()).toEqual([]);
    expect((await db.query("select status from jobs where id = $1", [job]))[0].status).toBe("dead");
    for (const raw of ["", "null", "[]", "{"]) expect((await call(views.POST, { raw })).status).toBe(400);
  });
  it("downloads as a file a spreadsheet does not run, with the filters of the screen", async () => {
    await call(views.POST, { body: { kind: "mailbox", id: ACCOUNT, reason: '=HYPERLINK("http://evil.test")' } });
    const result = await call(logExport.GET, { url: `/api/admin/log/export?action=customer_opened&target=${ACCOUNT}` });
    expect(result.headers.get("content-type")).toContain("text/csv");
    expect(result.text).toContain(`"'=HYPERLINK(""http://evil.test"")"`);
    expect((await logged()).at(-1)!.action).toBe("log_exported");
  });
});

describe("looking at one customer", () => {
  const operator = { id: "operator_of_this_test", email: OWNER }; // the log keeps what other tests did
  it("asks why first, then writes down every look, for half an hour, for that one customer only", async () => {
    expect(await lookAtCustomer(db, operator, "mailbox", OTHER)).toBeNull();
    await openCustomer(db, operator, { kind: "mailbox", id: OTHER, reason });
    expect(await lookAtCustomer(db, operator, "mailbox", OTHER)).toBe(reason);
    expect(await lookAtCustomer(db, operator, "mailbox", OTHER)).toBe(reason);
    expect(await lookAtCustomer(db, operator, "mailbox", ACCOUNT)).toBeNull();
    expect(await lookAtCustomer(db, operator, "person", OTHER)).toBeNull();
    expect(await lookAtCustomer(db, { id: "someone_else", email: "x@y.test" }, "mailbox", OTHER)).toBeNull();
    expect((await logged()).map((entry) => entry.action)).toEqual(["customer_opened", "customer_viewed", "customer_viewed"]);
    await db.query("insert into admin_log (at, operator_id, operator_email, action, target_kind, target_id, reason) values (now() - interval '31 minutes', $1, $2, 'customer_opened', 'mailbox', $3, 'Older request')", [operator.id, OWNER, ACCOUNT]);
    expect(await lookAtCustomer(db, operator, "mailbox", ACCOUNT)).toBeNull();
  });
  it("says when there is no such customer, and logs nothing", async () => {
    expect((await call(views.POST, { body: { kind: "person", id: "nobody", reason } })).status).toBe(404);
    expect(await logged()).toEqual([]);
  });
});

describe("pressing twice", () => {
  it("runs a failed job again once", async () => {
    const job = await deadJob();
    const press = () => call(retry.POST, { params: { id: job }, body: { reason } });
    const both = await Promise.all([press(), press()]);
    expect(both.map((result) => result.status)).toEqual([200, 200]);
    expect(both.filter((result) => result.json.already)).toHaveLength(1);
    expect((await db.query("select status, attempts from jobs where id = $1", [job]))[0]).toEqual({ status: "queued", attempts: 0 });
    expect((await logged()).map((entry) => [entry.action, entry.target_id, entry.mailbox_id])).toEqual([["job_retried", job, ACCOUNT]]);
    for (const wrong of ["0", "abc", "9999999999999999999999", "1; select 1"]) expect((await call(retry.POST, { params: { id: wrong }, body: { reason } })).status, wrong).toBe(404);
  });
  it("refuses a job that sends by itself, or that nobody has checked, and says why", async () => {
    for (const type of ["send-digest", "reports-send", "notify-flush", "reply-followup", "brand-new-kind"]) {
      const job = await deadJob(type);
      const result = await call(retry.POST, { params: { id: job }, body: { reason } });
      expect([result.status, result.json.error], type).toEqual([409, expect.stringMatching(/not run again from here/)]);
      expect((await db.query("select status from jobs where id = $1", [job]))[0].status).toBe("dead");
    }
    expect(await logged()).toEqual([]);
  });
  it("pauses and resumes a mailbox once, tells the customer why and not who", async () => {
    const message = "We are looking into a problem.";
    const start = () => call(pause.POST, { params: { id: OTHER }, body: { message, reason } });
    expect((await Promise.all([start(), start()])).filter((result) => result.json.already)).toHaveLength(1);
    const seen = await mailboxPause(db, OTHER);
    expect(seen).toEqual({ message, since: expect.any(Date) });
    expect(await mailboxPause(db, ACCOUNT)).toBeNull();
    const end = () => call(pause.DELETE, { params: { id: OTHER }, body: { reason } });
    expect((await Promise.all([end(), end()])).filter((result) => result.json.already)).toHaveLength(1);
    expect((await logged()).map((entry) => entry.action)).toEqual(["mailbox_paused", "mailbox_resumed"]);
    expect((await call(pause.POST, { params: { id: "no-such" }, body: { message, reason } })).status).toBe(404);
  });
  it("makes one announcement and one incident per form", async () => {
    const body = { id, title: "Planned work", body: "Line one\nline <b>two</b>", tone: "info", startsAt: null, endsAt: null, reason };
    const made = await Promise.all([1, 2].map(() => call(announcements.POST, { body })));
    expect(made.map((result) => result.status)).toEqual([200, 200]);
    expect(await currentAnnouncements(db)).toEqual([{ id, title: "Planned work", body: "Line one\nline <b>two</b>", tone: "info", starts_at: expect.any(Date), ends_at: null }]);
    for (let press = 0; press < 2; press++) expect((await call(announcement.DELETE, { params: { id }, body: { reason } })).status).toBe(200);
    expect(await currentAnnouncements(db)).toEqual([]);
    const incident = { id, title: "Slow", severity: "minor", startedAt: null, note: "ok" };
    for (let press = 0; press < 2; press++) expect((await call(incidents.POST, { body: incident })).status).toBe(200);
    const note = { id: "note-0001", body: "Fixed by itself", status: "resolved" };
    for (let press = 0; press < 2; press++) expect((await call(notes.POST, { params: { id }, body: note })).status).toBe(200);
    expect(await db.query("select status, resolved_at is not null as done from admin_incidents")).toEqual([{ status: "resolved", done: true }]);
    expect(await db.query("select 1 from admin_incident_notes")).toHaveLength(2);
    expect((await logged()).map((entry) => entry.action)).toEqual(["announcement_made", "announcement_ended", "incident_opened", "incident_noted"]);
    expect((await call(notes.POST, { params: { id: "no-such" }, body: { ...note, id: "note-0002" } })).status).toBe(404);
  });
  it("fills with sample data once; nothing in it is work for the worker", async () => {
    expect((await call(sample.POST, { method: "POST" })).status).toBe(200);
    const count = async () => (await db.query("select (select count(*) from users)::int as users, (select count(*) from jobs)::int as jobs, (select count(*) from help_votes)::int as votes"))[0];
    const first = await count();
    expect((await call(sample.POST, { method: "POST" })).json.already).toBe(true);
    expect(await count()).toEqual(first);
    expect(await db.query("select 1 from jobs where status = 'running' or (status = 'queued' and run_at < now() + interval '200 days')")).toEqual([]);
    expect(await db.query("select email from users where id like 'sample%' and email not like '%.example'")).toEqual([]);
    await db.query("delete from admin_mailbox_pauses");
  });
});

describe("announcements", () => {
  it("are refused when they end before they start, or are not dates", async () => {
    const base = { id, title: "T", body: "B", tone: "info", reason };
    for (const when of [{ startsAt: "2030-01-02T00:00:00Z", endsAt: "2030-01-01T00:00:00Z" }, { startsAt: null, endsAt: "2020-01-01T00:00:00Z" }, { startsAt: "tomorrow", endsAt: null }]) expect((await call(announcements.POST, { body: { ...base, ...when } })).status).toBe(400);
    expect((await call(announcements.POST, { body: { ...base, startsAt: "2030-01-01T00:00:00Z", endsAt: null } })).status).toBe(200);
    expect(await currentAnnouncements(db)).toEqual([]); // not yet
    expect((await call(announcement.PUT, { params: { id }, body: { ...base, startsAt: "2020-01-01T00:00:00Z", endsAt: null } })).status).toBe(200);
    expect(await currentAnnouncements(db)).toHaveLength(1);
  });
});

describe("flags", () => {
  const key = "service-announcements" as const;
  const put = (body: object, name: string = key) => call(flag.PUT, { params: { key: name }, method: "PUT", body: { enabled: true, rollout: 100, targets: [], reason, ...body } });
  it("answers the default until changed, then what the operator set, and keeps the history", async () => {
    expect(await flagOn(db, key, ACCOUNT)).toBe(true);
    await put({ enabled: false });
    expect(await flagOn(db, key, ACCOUNT)).toBe(false);
    await put({ rollout: 0, targets: [{ mailboxId: ACCOUNT, on: true }] });
    expect([await flagOn(db, key, ACCOUNT), await flagOn(db, key, OTHER)]).toEqual([true, false]);
    expect((await listFlags(db))[0]).toMatchObject({ key, on: 1, mailboxes: 2, changed: true });
    expect((await put({ rollout: 0, targets: [{ mailboxId: ACCOUNT, on: true }] })).json.already).toBe(true);
    for (let press = 0; press < 2; press++) expect((await call(flag.DELETE, { params: { key }, body: { reason } })).status).toBe(200);
    expect(await flagOn(db, key, OTHER)).toBe(true);
    const history = await logged();
    expect(history.map((entry) => entry.detail.after)).toEqual([{ enabled: false, rollout: 100, on: [], off: [] }, { enabled: true, rollout: 0, on: [ACCOUNT], off: [] }, "default"]);
    expect(history[1]!.detail.before).toEqual(history[0]!.detail.after);
  });
  it("refuses flags and mailboxes that do not exist, and shares outside 0 to 100", async () => {
    expect((await put({}, "no-such-flag")).status).toBe(404);
    expect((await put({}, "__proto__")).status).toBe(404);
    expect((await put({ targets: [{ mailboxId: "no-such", on: true }] })).status).toBe(409);
    for (const rollout of [-1, 101, 5.5, null, "50"]) expect((await put({ rollout })).status, String(rollout)).toBe(400);
    expect(await logged()).toEqual([]);
  });
});

describe("prices", () => {
  it("are set once, shown in the cost, and removed once", async () => {
    const { serviceCost } = await import("@app/db");
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, model, tokens_in, tokens_out) values ('d1', $1, 'm1', 't1', 'a@b.test', 's', 'r', 'applied', 'model-x', 1000000, 500000)", [ACCOUNT]);
    expect((await serviceCost(db, 7)).total).toMatchObject({ calls: 1, cost: null, complete: false });
    const body = { model: "model-x", inputPerMillion: 2, outputPerMillion: 4, reason };
    expect((await call(prices.PUT, { method: "PUT", body })).status).toBe(200);
    expect((await call(prices.PUT, { method: "PUT", body })).json.already).toBe(true);
    const cost = await serviceCost(db, 7);
    expect(cost.total).toMatchObject({ cost: 4, complete: true });
    expect(cost.days).toHaveLength(7);
    expect(cost.days.at(-1)!.cost).toBe(4);
    expect((await call(prices.DELETE, { method: "DELETE", body })).status).toBe(200);
    expect((await call(prices.DELETE, { method: "DELETE", body })).status).toBe(404);
    for (const wrong of [-1, null, "2"]) expect((await call(prices.PUT, { method: "PUT", body: { ...body, inputPerMillion: wrong } })).status).toBe(400);
    expect((await logged()).map((entry) => entry.action)).toEqual(["price_set", "price_removed"]);
  });
  it("counts AI use from every table the customer's own usage limit counts", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../../packages/db/src/admin/cost.ts", import.meta.url), "utf8");
    const tables = await db.query<{ t: string }>("select distinct table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'tokens_in'");
    for (const { t } of tables) expect(source, t).toMatch(new RegExp(`(from|join) ${t} `));
    expect(await adminQuery(db, "select count(*)::int as n from decisions d")).toEqual([{ n: 0 }]);
  });
});
