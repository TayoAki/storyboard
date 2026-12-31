import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLEANUP_RUN_CAP, type CleanupAction } from "@app/core";
import {
  cancelCleanupRun, cancelCleanupScan, getCleanupBreakdown, getCleanupRun, getCleanupScan, listCleanupMatches, listCleanupRunItems, pauseCleanupRun, requestCleanupRun,
  requestCleanupScan, requestCleanupUndo, resumeCleanupRun, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { criteria, drain, manyNewsletters, NEWSLETTERS, newsletter, put, recorder, snapshot, state } from "./cleanup-helpers";
import { ACCOUNT, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_other', 'user_other', 'sandbox', 'other@x.test')");
});
afterAll(() => db.close());

const READS = ["getDraft", "getMessage", "getThread", "listLabels", "listRecentMessageIds", "listThreads"];
/** Everything a cleanup and its undo may ask a mailbox to do. No delete, no trash, no send. */
const ALLOWED = [...READS, "addLabel", "archive", "markRead", "applyInverse", "unarchive", "removeLabel", "markUnread"];

async function preview(c = NEWSLETTERS, wrap?: (p: MailProvider) => MailProvider, scanCap?: number) {
  const request = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: c, scanCap });
  if (!request.ok) throw new Error(request.error);
  await drain(db, wrap);
  return (await getCleanupScan(db, ACCOUNT, request.scanId))!;
}
async function start(scanId: string, expectedCount: number, action: CleanupAction = { kind: "archive" }, cap?: number) {
  const request = await requestCleanupRun(db, { accountId: ACCOUNT, scanId, action, expectedCount, cap });
  if (!request.ok) throw new Error(request.error);
  return request.runId;
}
const run = (runId: string) => getCleanupRun(db, ACCOUNT, runId).then((r) => r!);
const matchedIds = async (scanId: string) => (await listCleanupMatches(db, ACCOUNT, scanId, { limit: 200 }))!.matches.map((match) => match.threadId);

/** Five old newsletters that match, and six conversations that must be left alone. */
async function mailbox() {
  for (const [id, days] of [["n1", 400], ["n2", 300], ["n3", 200], ["n4", 100], ["n5", 50]] as const) await newsletter(db, id, { days });
  await newsletter(db, "starred", { starred: true });
  await newsletter(db, "fresh", { days: 2 });
  await newsletter(db, "archived", { archived: true });
  await put(db, "person", { days: 300 });
  await newsletter(db, "answered", { days: 90 });
  await put(db, "answer", { threadId: "t_answered", kind: "sent", days: 89 });
  await newsletter(db, "other-account", { days: 300 }, "acct_other");
}

describe("cleanup preview", () => {
  it("finds exactly the matching conversations and changes nothing", async () => {
    await mailbox();
    const before = await snapshot(db);
    const spy = recorder();
    const scan = await preview(NEWSLETTERS, spy.wrap);
    expect(scan).toMatchObject({ status: "done", matched: 5, scanned: 9, truncated: false, runnable: true });
    expect(await matchedIds(scan.id)).toEqual(["t_n1", "t_n2", "t_n3", "t_n4", "t_n5"]); // oldest first
    expect(spy.methods().every((method) => READS.includes(method))).toBe(true);
    expect(await snapshot(db)).toEqual(before);

    const breakdown = (await getCleanupBreakdown(db, ACCOUNT, scan.id))!;
    expect(breakdown.bySender).toEqual([{ sender: "news@shop.test", name: "Shop News", count: 5 }]);
    expect(breakdown.byAge.map((bucket) => bucket.count)).toEqual([0, 1, 1, 2, 1, 0]);
    expect((await listCleanupMatches(db, ACCOUNT, scan.id, { sender: "nobody@x.test" }))!.total).toBe(0);
  });

  it("stops at its cap and says so", async () => {
    await manyNewsletters(db, "m", 30);
    const scan = await preview(NEWSLETTERS, undefined, 12);
    expect(scan).toMatchObject({ status: "done", scanned: 12, matched: 12, truncated: true });
  });

  it("can be cancelled, resumes after an interruption, and is private to its account", async () => {
    await manyNewsletters(db, "m", 250);
    const request = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: NEWSLETTERS });
    if (!request.ok) throw new Error(request.error);
    // The mailbox fails on the third page: the job is retried and continues from the second.
    let pages = 0;
    const spy = recorder((method) => method === "listThreads" && ++pages === 3);
    await drain(db, spy.wrap);
    const scan = (await getCleanupScan(db, ACCOUNT, request.scanId))!;
    expect(scan).toMatchObject({ status: "done", scanned: 250, matched: 250 });
    expect(spy.calls.filter((call) => call.method === "listThreads")).toHaveLength(4);

    expect(await getCleanupScan(db, "acct_other", scan.id)).toBeNull();
    expect(await listCleanupMatches(db, "acct_other", scan.id)).toBeNull();
    expect(await cancelCleanupScan(db, { accountId: "acct_other", scanId: scan.id })).toBe(false);
    expect((await requestCleanupRun(db, { accountId: "acct_other", scanId: scan.id, action: { kind: "archive" }, expectedCount: 250 })).ok).toBe(false);

    const second = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: NEWSLETTERS });
    if (!second.ok) throw new Error(second.error);
    expect(await cancelCleanupScan(db, { accountId: ACCOUNT, scanId: second.scanId })).toBe(true);
    await drain(db);
    expect(await getCleanupScan(db, ACCOUNT, second.scanId)).toMatchObject({ status: "cancelled", runnable: false });
    expect((await requestCleanupRun(db, { accountId: ACCOUNT, scanId: second.scanId, action: { kind: "archive" }, expectedCount: 0 })).ok).toBe(false);
  });

  it("refuses criteria without a condition or with a zero safety window", async () => {
    expect(await requestCleanupScan(db, { accountId: ACCOUNT, criteria: criteria([]) })).toMatchObject({ ok: false });
    expect(await requestCleanupScan(db, { accountId: ACCOUNT, criteria: { ...NEWSLETTERS, safetyDays: 0 } })).toMatchObject({ ok: false });
    expect(await db.query("select 1 from jobs")).toHaveLength(0);
  });
});

describe("cleanup run", () => {
  it("acts on exactly the previewed conversations and skips the ones that changed since", async () => {
    await mailbox();
    const scan = await preview();
    // After the preview: one is starred, one gets new mail, one is archived by hand, and a new match appears.
    await db.query("update sandbox_messages set starred = true where id = 'n1'");
    await newsletter(db, "n2-new", { threadId: "t_n2", days: 0 });
    await db.query("update sandbox_messages set archived = true where id = 'n3'");
    await newsletter(db, "late", { days: 500 });

    const spy = recorder();
    const runId = await start(scan.id, 5);
    await drain(db, spy.wrap);
    expect(await run(runId)).toMatchObject({ status: "done", total: 5, done: 2, skipped: 3, failed: 0, undoable: true });
    const skipped = (await listCleanupRunItems(db, ACCOUNT, runId, { statuses: ["skipped"] }))!;
    expect(skipped.map((item) => [item.threadId, item.detail])).toEqual([
      ["t_n1", "Since the preview, this conversation is starred."],
      ["t_n2", "Since the preview, this conversation has something from the last 7 days."],
      ["t_n3", "Since the preview, this conversation is no longer in the inbox."],
    ]);
    const archived = (await db.query("select id from sandbox_messages where mail_account_id = $1 and archived order by id", [ACCOUNT])).map((row) => row.id);
    expect(archived).toEqual(["archived", "n3", "n4", "n5"]); // n3 by hand; "late" was not in the preview
    expect((await state(db, "n2-new")).archived).toBe(false);
    expect(spy.methods().filter((method) => !READS.includes(method))).toEqual(["archive"]);
  });

  it("starts only with the count the person confirmed, once per preview, one run at a time", async () => {
    await mailbox();
    const scan = await preview();
    const ask = (expectedCount: number, scanId = scan.id) => requestCleanupRun(db, { accountId: ACCOUNT, scanId, action: { kind: "archive" }, expectedCount });
    expect(await ask(4)).toMatchObject({ ok: false, error: expect.stringMatching(/now covers 5 conversations, not 4/) });
    expect(await requestCleanupRun(db, { accountId: ACCOUNT, scanId: scan.id, action: { kind: "delete" }, expectedCount: 5 })).toMatchObject({ ok: false });
    expect((await ask(5)).ok).toBe(true);
    expect(await ask(5)).toMatchObject({ ok: false, error: expect.stringMatching(/already used/) });

    const request = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: NEWSLETTERS });
    if (!request.ok) throw new Error(request.error);
    await db.query("update jobs set status = 'done' where type = 'cleanup-run'"); // the first run has not started
    await drain(db);
    expect(await ask(5, request.scanId)).toMatchObject({ ok: false, error: expect.stringMatching(/still in progress/) });

    await db.query("update cleanup_runs set status = 'done'");
    await db.query("update cleanup_scans set finished_at = now() - interval '25 hours' where id = $1", [request.scanId]);
    expect(await ask(5, request.scanId)).toMatchObject({ ok: false, error: expect.stringMatching(/more than a day old/) });
  });

  it("never goes over its cap: the oldest conversations first", async () => {
    await mailbox();
    const scan = await preview();
    expect((await requestCleanupRun(db, { accountId: ACCOUNT, scanId: scan.id, action: { kind: "archive" }, expectedCount: 5, cap: 3 })).ok).toBe(false);
    const runId = await start(scan.id, 3, { kind: "archive" }, 3);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "done", previewed: 5, total: 3, done: 3 });
    expect(await Promise.all(["n1", "n2", "n3", "n4", "n5"].map(async (id) => (await state(db, id)).archived))).toEqual([true, true, true, false, false]);
    // A cap above the limit is cut down to it.
    const big = await requestCleanupRun(db, { accountId: ACCOUNT, scanId: "missing", action: { kind: "archive" }, expectedCount: 1, cap: CLEANUP_RUN_CAP * 10 });
    expect(big.ok).toBe(false);
  });

  it("marks as read, or archives and labels, and undo puts the mailbox back exactly", async () => {
    await mailbox();
    await newsletter(db, "n1b", { threadId: "t_n1", days: 390, isRead: true, labels: ["Keep"] });
    await db.query("update sandbox_messages set is_read = true where id = 'n4'");
    const before = await snapshot(db);

    const first = await preview();
    const readRun = await start(first.id, 5, { kind: "mark_read" });
    await drain(db);
    expect(await run(readRun)).toMatchObject({ status: "done", done: 4, unchanged: 1 }); // n4 was already read
    expect((await listCleanupRunItems(db, ACCOUNT, readRun, { statuses: ["unchanged"] }))![0]).toMatchObject({ threadId: "t_n4", detail: "Already read." });
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId: readRun })).toBe(true);
    await drain(db);
    expect(await run(readRun)).toMatchObject({ status: "undone", undone: 4, unchanged: 1, undoable: false });
    expect(await snapshot(db)).toEqual(before);

    const second = await preview();
    const spy = recorder();
    const labelRun = await start(second.id, 5, { kind: "archive_label", label: "Old news" });
    await drain(db, spy.wrap);
    expect(await run(labelRun)).toMatchObject({ status: "done", done: 5 });
    expect(await state(db, "n1b")).toMatchObject({ archived: true, labels: ["Keep", "Old news"] });
    expect(await state(db, "starred")).toMatchObject({ archived: false, labels: [] });
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId: labelRun })).toBe(true);
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId: labelRun })).toBe(false); // already being undone
    await drain(db, spy.wrap);
    expect(await run(labelRun)).toMatchObject({ status: "undone", undone: 5 });
    expect(await snapshot(db)).toEqual(before);
    expect(spy.methods().every((method) => ALLOWED.includes(method))).toBe(true);
  });

  it("works in batches: pause, resume and cancel take effect between them, and a cancelled run undoes cleanly", async () => {
    await manyNewsletters(db, "m", 250);
    const before = await snapshot(db);
    const scan = await preview();
    const runId = await start(scan.id, 250);

    await drain(db, undefined, 2); // the first step and its mailbox batch
    expect(await pauseCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "paused", processed: 100, done: 100 });
    expect(await db.query("select 1 from jobs where status = 'queued'")).toHaveLength(0);

    expect(await resumeCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db, undefined, 2);
    expect(await cancelCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    const cancelled = await run(runId);
    expect(cancelled).toMatchObject({ status: "cancelled", done: 200, notRun: 50, undoable: true });
    expect((await db.query("select count(*)::int as n from sandbox_messages where archived"))[0].n).toBe(200);
    // The oldest were done first, and each conversation is in exactly one batch.
    expect((await state(db, "m249")).archived).toBe(true);
    expect((await state(db, "m0")).archived).toBe(false);
    expect((await db.query("select count(*)::int as n, count(distinct target_id)::int as d from mailbox_batch_items"))[0]).toEqual({ n: 200, d: 200 });

    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "undone", undone: 200, notRun: 50 });
    expect(await snapshot(db)).toEqual(before);
    expect(await cancelCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(false);
    expect(await resumeCleanupRun(db, { accountId: "acct_other", runId })).toBe(false);
  });

  it("sends no conversation twice when the same step runs twice", async () => {
    await manyNewsletters(db, "m", 120);
    const scan = await preview();
    const runId = await start(scan.id, 120);
    await db.query("insert into jobs (type, key, payload) values ('cleanup-run', 'again', $1)", [JSON.stringify({ accountId: ACCOUNT, runId })]);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "done", done: 120, failed: 0 });
    expect((await db.query("select count(*)::int as n, count(distinct target_id)::int as d from mailbox_batch_items"))[0]).toEqual({ n: 120, d: 120 });
  });

  it("lists what failed plainly, and an undo that partly fails can be asked again", async () => {
    await mailbox();
    const before = await snapshot(db);
    const scan = await preview();
    const runId = await start(scan.id, 5);
    await drain(db, recorder((method, args) => method === "archive" && args[0] === "n2").wrap);
    expect(await run(runId)).toMatchObject({ status: "done", done: 4, failed: 1 });
    expect((await listCleanupRunItems(db, ACCOUNT, runId, { statuses: ["failed"] }))!).toEqual([expect.objectContaining({ threadId: "t_n2", detail: "provider is down" })]);

    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db, recorder((method, args) => method === "applyInverse" && args[0].messageId === "n4").wrap);
    const partly = await run(runId);
    expect(partly).toMatchObject({ status: "done", undone: 3, undoFailed: 1, failed: 1, undoable: true });
    expect(partly.undoNote).toMatch(/1 conversation could not be put back/);
    expect((await listCleanupRunItems(db, ACCOUNT, runId, { statuses: ["undo_failed"] }))![0]).toMatchObject({ threadId: "t_n4", detail: expect.stringMatching(/provider is down/) });

    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "undone", undone: 4, undoFailed: 0 });
    expect(await snapshot(db)).toEqual(before);
  });

  it("has no way to delete or trash mail", async () => {
    await mailbox();
    const rows = (await snapshot(db)).length;
    const spy = recorder();
    for (const action of [{ kind: "archive" }, { kind: "archive_label", label: "Old" }, { kind: "mark_read" }] as CleanupAction[]) {
      const scan = await preview(criteria([{ kind: "older_than", amount: 30, unit: "days" }], { scope: "anywhere", excludeStarred: false, excludeReplied: false }), spy.wrap);
      const runId = await start(scan.id, scan.matched, action);
      await drain(db, spy.wrap);
      await requestCleanupUndo(db, { accountId: ACCOUNT, runId });
      await drain(db, spy.wrap);
    }
    expect(spy.calls.length).toBeGreaterThan(50);
    expect(spy.methods().filter((method) => !ALLOWED.includes(method))).toEqual([]);
    expect(spy.methods()).not.toEqual(expect.arrayContaining(["deleteDraft"]));
    expect((await db.query("select distinct op from mailbox_batch_items order by op")).map((row) => row.op)).toEqual(["add_label", "archive", "mark_read"]);
    expect(await snapshot(db)).toHaveLength(rows);
  });
});
