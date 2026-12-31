import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createSandboxStore, createSavedReport, deleteReportFacts, deleteSavedReport, getAccount, listReportSends, REPORT_JOBS, requestReportHistory, requestReportSend, runOne, sendScheduledReport, updateSavedReport, upcomingReports,
  type Db, type SavedReportInput,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => {
  await reset(db);
  await createSandboxStore(db, ACCOUNT).insert({ id: "m1", threadId: "t1", kind: "inbound", fromName: "Ann", fromEmail: "ann@acme.test", toEmail: OWNER, subject: "Hi", body: "Hi", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - 20 * 86_400_000) });
  await requestReportHistory(db, ACCOUNT, "all");
  await drain();
});
afterAll(() => db.close());

const engine = (wrap?: (provider: MailProvider) => MailProvider) => engineFor(db, fakePlanner(), wrap);
async function drain(e = engine()) { for (let i = 0; i < 200; i++) if (!(await runOne(db, handlersFor(e), { backoffSeconds: 0 }))) return; }
const REPORT: SavedReportInput = { name: "Weekly look", period: "last_30", sections: ["volume", "people"], schedule: { every: "week", weekday: 1, monthDay: 1, time: "08:00" } };
const make = async (extra: Partial<SavedReportInput> = {}, now = new Date()) => { const made = await createSavedReport(db, ACCOUNT, { ...REPORT, ...extra }, now); if (!made.ok) throw new Error(made.error); return made; };
const jobs = () => db.query("select payload->>'day' as day, status, run_at from jobs where type = $1 order by id", [REPORT_JOBS.send]);
const today = new Date().toISOString().slice(0, 10);
/** The job for today, as the queue would hand it out. */
const dueToday = async (id: string) => db.query("update jobs set run_at = now(), key = key || ':today', payload = jsonb_set(payload, '{day}', to_jsonb($2::text)) where type = $1 and status = 'queued' and payload->>'reportId' = $3", [REPORT_JOBS.send, today, id]);

describe("scheduled reports", () => {
  it("send one email to the account's own address, and leave the next one queued", async () => {
    const { id } = await make();
    await dueToday(id);
    await drain();
    const mails = await sent(db);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to_email: OWNER });
    expect(mails[0].subject).toMatch(/^Weekly look: Last 30 days/);
    expect(mails[0].body).toMatch(/Received: 1/);
    expect(mails[0].body).toMatch(/Covers /);
    expect(await listReportSends(db, ACCOUNT, id)).toMatchObject([{ kind: "scheduled", status: "sent", recipient: OWNER }]);
    expect((await jobs()).filter((job) => job.status === "queued")).toHaveLength(1);
    // The email itself is a note to oneself: it does not change the next report.
    await requestReportHistory(db, ACCOUNT, "all");
    await drain();
    expect((await db.query("select kind from mail_facts where outbound")).map((row) => row.kind)).toEqual(["self"]);
  });

  it("the same day twice, by two workers at once or a retried job, is one email", async () => {
    const { id } = await make();
    const account = (await getAccount(db, ACCOUNT))!;
    let calls = 0;
    const send = async () => { calls++; await new Promise((done) => setTimeout(done, 30)); return `x${calls}`; };
    await Promise.all([1, 2, 3].map(() => sendScheduledReport(db, account, { reportId: id, day: today }, send)));
    await sendScheduledReport(db, account, { reportId: id, day: today }, send);
    expect(calls).toBe(1);
    expect(await listReportSends(db, ACCOUNT)).toMatchObject([{ status: "sent" }]);
  });

  it("a send that failed or was cut off is never repeated", async () => {
    const { id } = await make();
    const account = (await getAccount(db, ACCOUNT))!;
    await sendScheduledReport(db, account, { reportId: id, day: today }, async () => { throw new Error("timeout"); });
    let calls = 0;
    await sendScheduledReport(db, account, { reportId: id, day: today }, async () => { calls++; return "x"; });
    expect(calls).toBe(0);
    expect(await listReportSends(db, ACCOUNT)).toMatchObject([{ status: "failed", note: "timeout" }]);
    await db.query("update report_sends set status = 'sending'");
    await sendScheduledReport(db, account, { reportId: id, day: today }, async () => { calls++; return "x"; });
    expect(calls).toBe(0);
    expect(await listReportSends(db, ACCOUNT)).toMatchObject([{ status: "unknown" }]);
  });

  it("a job that comes up days late, a switched-off report and one with nothing read send nothing", async () => {
    const { id } = await make();
    const account = (await getAccount(db, ACCOUNT))!;
    const never = async () => { throw new Error("must not send"); };
    await sendScheduledReport(db, account, { reportId: id, day: "2020-01-06" }, never);
    expect(await listReportSends(db, ACCOUNT)).toEqual([]);
    await deleteReportFacts(db, ACCOUNT);
    await sendScheduledReport(db, account, { reportId: id, day: today }, never);
    expect(await listReportSends(db, ACCOUNT)).toMatchObject([{ status: "skipped", note: expect.stringMatching(/turned off/) }]);
    await updateSavedReport(db, ACCOUNT, id, { ...REPORT, schedule: { ...REPORT.schedule, every: "off" } });
    expect((await upcomingReports(db, ACCOUNT)).size).toBe(0);
    await sendScheduledReport(db, account, { reportId: id, day: today }, never);
    expect(await listReportSends(db, ACCOUNT)).toHaveLength(1);
  });

  it("changing or deleting a report moves or removes its one job", async () => {
    const now = new Date("2026-03-25T12:00:00Z"); // a Wednesday
    const { id, next } = await make({}, now);
    expect(next!.toISOString()).toBe("2026-03-30T08:00:00.000Z");
    const moved = await updateSavedReport(db, ACCOUNT, id, { ...REPORT, schedule: { every: "month", weekday: 1, monthDay: 5, time: "07:30" } }, now);
    expect(moved.ok && moved.next!.toISOString()).toBe("2026-04-05T07:30:00.000Z");
    expect(await jobs()).toHaveLength(1);
    expect(await createSavedReport(db, ACCOUNT, { ...REPORT, name: "weekly LOOK" })).toMatchObject({ ok: false, code: "name_taken" });
    await deleteSavedReport(db, ACCOUNT, id);
    expect(await jobs()).toEqual([]);
  });
});

describe("sending one now", () => {
  it("goes out once, however often its job runs", async () => {
    const { id } = await make({ schedule: { ...REPORT.schedule, every: "off" } });
    const account = (await getAccount(db, ACCOUNT))!;
    expect(await requestReportSend(db, account, id)).toMatchObject({ ok: true });
    expect(await requestReportSend(db, account, id)).toMatchObject({ ok: false, code: "busy" });
    await drain();
    await db.query("update jobs set status = 'queued', run_at = now() where type = $1", [REPORT_JOBS.sendNow]);
    await drain();
    expect(await sent(db)).toHaveLength(1);
    expect(await listReportSends(db, ACCOUNT)).toMatchObject([{ kind: "manual", status: "sent", recipient: OWNER }]);
  });
});
