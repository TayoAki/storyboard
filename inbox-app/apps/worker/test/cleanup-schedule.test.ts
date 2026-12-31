import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanupPeriod, nextCleanupRun } from "@app/core";
import {
  buildOldMail, claim, createSandboxStore, deleteCleanupPreset, fillSandboxWithOldMail, getAccount, getCleanupPreset, listCleanupPresets, listCleanupRuns, requestCleanupUndo, resumeCleanupPreset,
  runOne, runScheduledCleanup, saveCleanupPreset, scheduledCleanupKey, type Db,
} from "@app/db";
import { readOnly, SandboxMailProvider } from "@app/mail";
import { DAY, drain, manyNewsletters, NEWSLETTERS, newsletter, put, recorder, snapshot } from "./cleanup-helpers";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const scheduledJobs = () => db.query("select key, status, run_at, payload from jobs where type = 'cleanup-scheduled' order by id");
const runs = () => listCleanupRuns(db, ACCOUNT);
const reader = () => readOnly(new SandboxMailProvider(createSandboxStore(db, ACCOUNT), OWNER));

async function preset(values: Record<string, unknown> = {}) {
  const saved = await saveCleanupPreset(db, { accountId: ACCOUNT, values: { name: "Old newsletters", criteria: NEWSLETTERS, action: { kind: "archive" }, schedule: "weekly", ...values } });
  if (!saved.ok) throw new Error(saved.error);
  return saved.presetId;
}
/** Queue this period's job as if its time had come. `suffix` makes a second job for the same period. */
async function due(presetId: string, suffix = "") {
  const period = cleanupPeriod("weekly", new Date());
  await db.query("insert into jobs (type, key, payload) values ('cleanup-scheduled', $1, $2) on conflict (key) do update set run_at = now()", [scheduledCleanupKey(presetId, period) + suffix, JSON.stringify({ accountId: ACCOUNT, presetId, period })]);
  return period;
}

describe("saved cleanups", () => {
  it("keeps exactly one upcoming job per scheduled preset, through every change", async () => {
    const id = await preset();
    const next = nextCleanupRun("weekly", new Date());
    expect((await scheduledJobs()).map((job) => [job.key, job.status, job.run_at])).toEqual([[scheduledCleanupKey(id, next.period), "queued", next.runAt]]);
    expect((await getCleanupPreset(db, ACCOUNT, id))!.nextRunAt).toEqual(next.runAt);

    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { scheduleCap: 50 } });
    expect(await scheduledJobs()).toHaveLength(1);
    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { schedule: "monthly" } });
    const monthly = nextCleanupRun("monthly", new Date());
    expect((await scheduledJobs()).map((job) => job.key)).toEqual([scheduledCleanupKey(id, monthly.period)]);
    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { schedule: "off" } });
    expect(await scheduledJobs()).toHaveLength(0);
    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { schedule: "weekly" } });
    expect(await deleteCleanupPreset(db, { accountId: ACCOUNT, presetId: id })).toBe(true);
    expect(await scheduledJobs()).toHaveLength(0);
    expect(await listCleanupPresets(db, ACCOUNT)).toEqual([]);
  });

  it("checks what is saved and keeps accounts apart", async () => {
    const save = (values: Record<string, unknown>, presetId?: string, accountId = ACCOUNT) => saveCleanupPreset(db, { accountId, presetId, values });
    const good = { name: "Mine", criteria: NEWSLETTERS, action: { kind: "archive" } };
    expect(await save({ ...good, name: " " })).toMatchObject({ ok: false });
    expect(await save({ ...good, criteria: { ...NEWSLETTERS, safetyDays: 0 } })).toMatchObject({ ok: false });
    expect(await save({ ...good, action: { kind: "trash" } })).toMatchObject({ ok: false });
    expect(await save({ ...good, schedule: "hourly" })).toMatchObject({ ok: false });
    expect(await save({ ...good, scheduleCap: 100000 })).toMatchObject({ ok: false });
    const saved = await save(good);
    if (!saved.ok) throw new Error(saved.error);
    expect(await save({ ...good, name: "mine" })).toMatchObject({ ok: false, error: expect.stringMatching(/already have/) });
    expect((await getCleanupPreset(db, ACCOUNT, saved.presetId))!).toMatchObject({ name: "Mine", schedule: "off", scheduleCap: 500, nextRunAt: null });

    await db.query("insert into users (id, email) values ('user_other', 'other@x.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_other', 'user_other', 'sandbox', 'other@x.test')");
    expect(await save({ schedule: "weekly" }, saved.presetId, "acct_other")).toMatchObject({ ok: false });
    expect(await deleteCleanupPreset(db, { accountId: "acct_other", presetId: saved.presetId })).toBe(false);
    expect(await getCleanupPreset(db, "acct_other", saved.presetId)).toBeNull();
    expect(await scheduledJobs()).toHaveLength(0);
  });
});

describe("scheduled cleanup", () => {
  it("runs once per period under duplicate jobs and retries, records the run, and queues the next period", async () => {
    for (const id of ["n1", "n2", "n3"]) await newsletter(db, id);
    await put(db, "person");
    const before = await snapshot(db);
    const id = await preset();
    const period = await due(id);
    await due(id, ":again"); // a duplicate job for the same period
    // The mailbox is down for the first two reads, so the first job is retried.
    let reads = 0;
    const spy = recorder((method) => method === "listThreads" && ++reads <= 2);
    await drain(db, spy.wrap);

    const all = await runs();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ trigger: "scheduled", period, presetName: "Old newsletters", status: "done", previewed: 3, total: 3, done: 3, undoable: true });
    expect((await db.query("select count(*)::int as n from sandbox_messages where archived"))[0].n).toBe(3);
    expect((await db.query("select count(*)::int as n from mailbox_batches"))[0].n).toBe(1);
    const next = nextCleanupRun("weekly", new Date());
    expect((await scheduledJobs()).filter((job) => job.status === "queued").map((job) => job.key)).toEqual([scheduledCleanupKey(id, next.period)]);
    expect((await getCleanupPreset(db, ACCOUNT, id))!.baselineCount).toBe(3);

    // Running the same period yet again changes nothing.
    await due(id, ":third");
    await drain(db);
    expect(await runs()).toHaveLength(1);

    // The same undo as a run started by hand.
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId: all[0]!.id })).toBe(true);
    await drain(db);
    expect((await runs())[0]).toMatchObject({ status: "undone", undone: 3 });
    expect(await snapshot(db)).toEqual(before);
  });

  it("does not lose a run that is waiting for its retry when a duplicate job turns up", async () => {
    await newsletter(db, "n1");
    const id = await preset();
    const period = await due(id);
    const down = recorder((method) => method === "listThreads");
    await runOne(db, handlersFor(engineFor(db, fakePlanner(), down.wrap)), { backoffSeconds: 3600 }); // fails; its retry is an hour away
    expect((await runs())[0]).toMatchObject({ status: "preparing", period });
    await due(id, ":again");
    await db.query("update jobs set run_at = now() + interval '1 hour' where status = 'queued' and key not like '%:again'");
    await drain(db);
    expect((await runs())[0]).toMatchObject({ status: "preparing" }); // the duplicate neither ran it nor removed it
    await db.query("update jobs set run_at = now() where key = $1", [scheduledCleanupKey(id, period)]);
    await drain(db);
    expect(await runs()).toHaveLength(1);
    expect((await runs())[0]).toMatchObject({ status: "done", done: 1 });
  });

  it("previews a large mailbox in slices without losing its claim on the period", async () => {
    await manyNewsletters(db, "m", 250);
    const id = await preset();
    const period = await due(id);
    const account = (await getAccount(db, ACCOUNT))!;
    const outcomes: string[] = [];
    for (let turn = 0; turn < 6 && outcomes.at(-1) !== "started"; turn++) {
      const job = (await claim(db))!;
      outcomes.push(await runScheduledCleanup(db, reader(), account, job, { sliceMs: 0 }));
      await db.query("update jobs set status = 'done' where id = $1", [job.id]);
    }
    expect(outcomes).toEqual(["more", "more", "started"]);
    await drain(db);
    expect(await runs()).toHaveLength(1);
    expect((await runs())[0]).toMatchObject({ period, status: "done", previewed: 250, done: 250 });
  });

  it("keeps its schedule while the mailbox is disconnected, and says the run did not happen", async () => {
    await newsletter(db, "n1");
    const id = await preset();
    const period = await due(id);
    await db.query("update mail_accounts set status = 'disconnected' where id = $1", [ACCOUNT]);
    await drain(db);
    expect((await runs())[0]).toMatchObject({ status: "failed", period, note: expect.stringMatching(/not connected/) });
    expect((await getCleanupPreset(db, ACCOUNT, id))!.nextRunAt).toEqual(nextCleanupRun("weekly", new Date()).runAt);
  });

  it("respects the per-run cap and ignores a job for a period that has passed", async () => {
    await manyNewsletters(db, "m", 8);
    const id = await preset({ scheduleCap: 5 });
    await db.query("insert into jobs (type, key, payload) values ('cleanup-scheduled', 'late', $1)", [JSON.stringify({ accountId: ACCOUNT, presetId: id, period: "2020-W01" })]);
    await drain(db);
    expect(await runs()).toHaveLength(0);

    await due(id);
    await drain(db);
    const [run] = await runs();
    expect(run).toMatchObject({ status: "done", previewed: 8, total: 5, done: 5, note: "Limited to 5 of 8 matching conversations." });
    expect((await db.query("select id from sandbox_messages where archived order by id")).map((row) => row.id)).toEqual(["m3", "m4", "m5", "m6", "m7"]); // the oldest five
  });

  it("holds a run that would touch far more mail than the last one, pauses the preset, and resumes on request", async () => {
    for (const id of ["n1", "n2"]) await newsletter(db, id);
    const id = await preset();
    await due(id);
    await drain(db);
    expect((await runs())[0]).toMatchObject({ status: "done", done: 2 });

    // A week later the same criteria suddenly cover 150 more conversations.
    await manyNewsletters(db, "m", 150);
    const before = await snapshot(db);
    const account = (await getAccount(db, ACCOUNT))!;
    const nextWeek = new Date(Date.now() + 7 * DAY);
    const period = cleanupPeriod("weekly", nextWeek);
    const outcome = await runScheduledCleanup(db, reader(), account, { id: 9001, payload: { accountId: ACCOUNT, presetId: id, period } }, { now: nextWeek });
    expect(outcome).toBe("held");
    await drain(db);
    expect(await snapshot(db)).toEqual(before);
    const [held] = await runs();
    expect(held).toMatchObject({ status: "held", period, previewed: 150, total: 0, undoable: false });
    expect(held!.note).toMatch(/would touch 150 conversations; the last one found 2/);
    const paused = (await getCleanupPreset(db, ACCOUNT, id))!;
    expect(paused).toMatchObject({ nextRunAt: null, baselineCount: 2 });
    expect(paused.pausedAt).not.toBeNull();
    expect(paused.pausedReason).toMatch(/Nothing was changed/);
    expect((await scheduledJobs()).filter((job) => job.status === "queued")).toHaveLength(0);

    // While paused, a job that turns up does nothing.
    expect(await runScheduledCleanup(db, reader(), account, { id: 9002, payload: { accountId: ACCOUNT, presetId: id, period: "x" } }, { now: nextWeek })).toBe("skipped");

    expect(await resumeCleanupPreset(db, { accountId: "nobody", presetId: id })).toBe(false);
    expect(await resumeCleanupPreset(db, { accountId: ACCOUNT, presetId: id, now: nextWeek })).toBe(true);
    const resumed = (await getCleanupPreset(db, ACCOUNT, id))!;
    expect(resumed).toMatchObject({ pausedAt: null, baselineCount: 150 });
    const following = nextCleanupRun("weekly", nextWeek);
    expect(resumed.nextRunAt).toEqual(following.runAt);

    // The period after that runs normally, within the cap.
    const later = new Date(following.runAt.getTime() + 1000);
    expect(await runScheduledCleanup(db, reader(), account, { id: 9003, payload: { accountId: ACCOUNT, presetId: id, period: following.period } }, { now: later })).toBe("started");
    await drain(db);
    expect((await runs())[0]).toMatchObject({ status: "done", previewed: 150, total: 150, done: 150 });
  });

  it("keeps the old reference size when the criteria were corrected before resuming", async () => {
    const id = await preset();
    await db.query("update cleanup_presets set baseline_count = 4, paused_at = now(), paused_reason = 'x' where id = $1", [id]);
    await db.query("insert into cleanup_runs (id, mail_account_id, preset_id, trigger, period, criteria, action, status, previewed) select 'cr_held', mail_account_id, id, 'scheduled', '2020-W01', criteria, action, 'held', 900 from cleanup_presets where id = $1", [id]);
    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { criteria: { ...NEWSLETTERS, safetyDays: 14 } } });
    expect(await resumeCleanupPreset(db, { accountId: ACCOUNT, presetId: id })).toBe(true);
    expect((await getCleanupPreset(db, ACCOUNT, id))!).toMatchObject({ baselineCount: 4, pausedAt: null });
  });

  it("does nothing once the preset is switched off or deleted", async () => {
    await newsletter(db, "n1");
    const id = await preset();
    await due(id);
    await saveCleanupPreset(db, { accountId: ACCOUNT, presetId: id, values: { schedule: "off" } });
    await due(id, ":stray"); // the queued one was removed with the schedule; a stray job still finds it off
    await drain(db);
    expect(await runs()).toHaveLength(0);
    expect((await db.query("select count(*)::int as n from sandbox_messages where archived"))[0].n).toBe(0);
  });
});

describe("sample mail for the sandbox", () => {
  it("builds varied, back-dated conversations, the same for the same seed", () => {
    const now = new Date("2026-12-31T00:00:00Z");
    const mail = buildOldMail(2000, OWNER, { seed: 7, now });
    expect(buildOldMail(2000, OWNER, { seed: 7, now })).toEqual(mail);
    expect(new Set(mail.map((m) => m.threadId)).size).toBe(2000);
    expect(new Set(mail.map((m) => m.id)).size).toBe(mail.length);
    const share = (test: (m: (typeof mail)[number]) => boolean) => mail.filter(test).length / mail.length;
    expect(share((m) => "List-Id" in m.headers)).toBeGreaterThan(0.2);
    expect(share((m) => m.headers["Auto-Submitted"] === "auto-generated")).toBeGreaterThan(0.1);
    expect(share((m) => m.kind === "sent")).toBeGreaterThan(0.05);
    expect(share((m) => m.starred)).toBeGreaterThan(0.005);
    expect(share((m) => !m.isRead)).toBeGreaterThan(0.2);
    expect(share((m) => now.getTime() - m.createdAt.getTime() > 365 * DAY)).toBeGreaterThan(0.4);
    expect(mail.some((m) => now.getTime() - m.createdAt.getTime() < 7 * DAY)).toBe(true);
    expect(mail.every((m) => m.createdAt.getTime() < now.getTime() && /\.example$/.test(m.fromEmail.split("@")[1]!) || m.fromEmail === OWNER)).toBe(true);
    expect(new Set(mail.filter((m) => m.kind === "inbound").map((m) => m.fromEmail)).size).toBeGreaterThan(25);
  });

  it("fills a sandbox mailbox without queueing anything, and refuses any other account", async () => {
    const account = (await getAccount(db, ACCOUNT))!;
    expect(await fillSandboxWithOldMail(db, { ...account, provider: "composio" }, { count: 10 })).toMatchObject({ ok: false });
    expect(await fillSandboxWithOldMail(db, account, { count: 0 })).toMatchObject({ ok: false });
    expect(await fillSandboxWithOldMail(db, account, { count: 100000 })).toMatchObject({ ok: false });
    const filled = await fillSandboxWithOldMail(db, account, { count: 300, seed: 1 });
    expect(filled).toMatchObject({ ok: true, threads: 300 });
    expect((await db.query("select count(distinct thread_id)::int as n from sandbox_messages where mail_account_id = $1", [ACCOUNT]))[0].n).toBe(300);
    expect(await db.query("select 1 from jobs union all select 1 from inbound_events union all select 1 from decisions")).toHaveLength(0);
    // A second fill adds more rather than colliding.
    expect(await fillSandboxWithOldMail(db, account, { count: 50, seed: 1 })).toMatchObject({ ok: true });
    const page = await reader().listThreads({ view: "inbox", limit: 5 });
    expect(page.threads).toHaveLength(5);
    expect((await reader().getThread(page.threads[0]!.threadId)).messages.length).toBeGreaterThan(0);
  });
});
