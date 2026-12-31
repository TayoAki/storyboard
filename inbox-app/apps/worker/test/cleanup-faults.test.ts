import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelCleanupRun, getCleanupRun, getCleanupScan, listCleanupRunItems, requestCleanupRun, requestCleanupScan, requestCleanupUndo, resumeCleanupRun, runCleanupScan, getAccount, runUntilEmpty, type Db,
} from "@app/db";
import { readOnly, SandboxMailProvider, type MailProvider } from "@app/mail";
import { createSandboxStore } from "@app/db";
import { criteria, drain, manyNewsletters, NEWSLETTERS, newsletter, put, recorder, snapshot, state } from "./cleanup-helpers";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

/** Cleanup when things go wrong or change at a bad moment: outages, late mail, interrupted jobs. */

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

async function scan(c = NEWSLETTERS, wrap?: (p: MailProvider) => MailProvider) {
  const request = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: c });
  if (!request.ok) throw new Error(request.error);
  await drain(db, wrap);
  return (await getCleanupScan(db, ACCOUNT, request.scanId))!;
}
async function start(scanId: string, expectedCount: number) {
  const request = await requestCleanupRun(db, { accountId: ACCOUNT, scanId, action: { kind: "archive" }, expectedCount });
  if (!request.ok) throw new Error(request.error);
  return request.runId;
}
const run = async (runId: string) => (await getCleanupRun(db, ACCOUNT, runId))!;

describe("cleanup preview, when the mailbox misbehaves", () => {
  it("counts a conversation that will not open instead of saying it does not match", async () => {
    for (const id of ["n1", "n2", "n3"]) await newsletter(db, id);
    const found = await scan(NEWSLETTERS, recorder((method, args) => method === "getThread" && args[0] === "t_n2").wrap);
    expect(found).toMatchObject({ status: "done", matched: 2, unreadable: 1 });
  });

  it("tries again after an outage, and fails plainly when it does not end", async () => {
    await manyNewsletters(db, "m", 10);
    let opened = 0;
    const brief = await scan(NEWSLETTERS, recorder((method) => method === "getThread" && ++opened <= 3).wrap);
    expect(brief).toMatchObject({ status: "done", matched: 10, unreadable: 0 });
    const lasting = await scan(NEWSLETTERS, recorder((method) => method === "getThread").wrap);
    expect(lasting).toMatchObject({ status: "failed", runnable: false, error: expect.stringMatching(/could not be read: provider is down/) });
  });

  it("works in slices that add up to the same result", async () => {
    await manyNewsletters(db, "m", 250);
    const request = await requestCleanupScan(db, { accountId: ACCOUNT, criteria: NEWSLETTERS });
    if (!request.ok) throw new Error(request.error);
    const account = (await getAccount(db, ACCOUNT))!;
    const reader = readOnly(new SandboxMailProvider(createSandboxStore(db, ACCOUNT), OWNER));
    const outcomes = [];
    for (let turn = 0; turn < 4; turn++) outcomes.push(await runCleanupScan(db, reader, account, request.scanId, { sliceMs: 0 }));
    expect(outcomes).toEqual(["more", "more", "done", "skipped"]);
    expect(await getCleanupScan(db, ACCOUNT, request.scanId)).toMatchObject({ status: "done", scanned: 250, matched: 250, truncated: false });
  });

  it("counts a change a rule made as the app's, also when it was undone", async () => {
    await newsletter(db, "n1");
    await newsletter(db, "n2");
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('d1', $1, 'n1', 't_n1', 'news@shop.test', 's', 'r', 'applied')", [ACCOUNT]);
    await db.query("insert into actions_log (id, decision_id, position, type, params, tier, status, policy_reason) values ('a1', 'd1', 0, 'archive', '{}', 1, 'undone', 'x')");
    expect(await scan(criteria([{ kind: "untouched" }]))).toMatchObject({ matched: 1 });
  });
});

describe("cleanup run, when things change or break", () => {
  it("leaves mail alone that arrives between the check and the change", async () => {
    await newsletter(db, "n1");
    const found = await scan();
    const runId = await start(found.id, 1);
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { limit: 1 }); // checked and handed over, not yet changed
    await newsletter(db, "late", { threadId: "t_n1", days: 0 });
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "done", done: 1 });
    expect((await state(db, "n1")).archived).toBe(true);
    expect((await state(db, "late")).archived).toBe(false);
  });

  it("says what was already so, without touching it", async () => {
    await newsletter(db, "n1");
    await newsletter(db, "n2", { archived: true });
    await put(db, "sent", { threadId: "t_n2", kind: "sent" });
    const found = await scan(criteria([{ kind: "bulk" }], { scope: "anywhere", excludeReplied: false }));
    expect(found.matched).toBe(2);
    const before = await snapshot(db);
    const runId = await start(found.id, 2);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "done", done: 1, unchanged: 1, toUndo: 1 });
    expect((await state(db, "sent")).archived).toBe(false);
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await snapshot(db)).toEqual(before);
  });

  it("lists a conversation that will not open as failed, with nothing to undo for it", async () => {
    await newsletter(db, "n1");
    const found = await scan();
    const runId = await start(found.id, 1);
    await drain(db, recorder((method) => method === "getThread").wrap);
    expect(await run(runId)).toMatchObject({ status: "done", failed: 1, done: 0, skipped: 0, undoable: false });
    expect((await listCleanupRunItems(db, ACCOUNT, runId, { statuses: ["failed"] }))![0]!.detail).toMatch(/could not be read.*provider is down/);
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(false);
  });

  it("pauses by itself in a lasting outage, does not call it a skip, and goes on when resumed", async () => {
    await manyNewsletters(db, "m", 5);
    const found = await scan();
    const runId = await start(found.id, 5);
    await drain(db, recorder((method) => method === "getThread").wrap);
    expect(await run(runId)).toMatchObject({ status: "paused", processed: 0, note: expect.stringMatching(/^Paused by itself: the mailbox could not be read/) });
    expect(await resumeCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "done", done: 5, note: null });
  });

  it("stops where it is when the mailbox is disconnected; the undo can be asked for again once it is back", async () => {
    await manyNewsletters(db, "m", 150);
    const before = await snapshot(db);
    const found = await scan();
    const runId = await start(found.id, 150);
    await drain(db, undefined, 2); // the first batch
    await db.query("update mail_accounts set status = 'disconnected' where id = $1", [ACCOUNT]);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "paused", done: 100, note: expect.stringMatching(/not connected/) });
    expect(await cancelCleanupRun(db, { accountId: ACCOUNT, runId })).toBe(true);
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "cancelled", undoable: true, undoNote: expect.stringMatching(/not connected/) });
    await db.query("update mail_accounts set status = 'active' where id = $1", [ACCOUNT]);
    expect(await requestCleanupUndo(db, { accountId: ACCOUNT, runId })).toBe(true);
    await drain(db);
    expect(await run(runId)).toMatchObject({ status: "undone", undone: 100, notRun: 50 });
    expect(await snapshot(db)).toEqual(before);
  });
});
