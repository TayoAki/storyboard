import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createSandboxStore, getMailboxBatch, listMailboxBatches, MAILBOX_JOBS, MAX_MAILBOX_OPS, requestBatchUndo, requestMailboxOps, runUntilEmpty,
  type Db, type MailboxOp,
} from "@app/db";
import type { MailProvider, SandboxMessage } from "@app/mail";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_other', 'sandbox', 'other@x.test')", [OTHER]);
});
afterAll(() => db.close());

const OTHER = "acct_other";
const T0 = Date.parse("2026-05-01T09:00:00Z");
const drain = (wrap?: (p: MailProvider) => MailProvider, limit?: number) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0, limit });
const store = (account = ACCOUNT) => createSandboxStore(db, account);
const get = (id: string, account = ACCOUNT) => store(account).get(id);

async function put(id: string, overrides: Partial<SandboxMessage> = {}, account = ACCOUNT) {
  const kind = overrides.kind ?? "inbound";
  await store(account).insert({
    id, threadId: `t_${id}`, kind, fromName: null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER, toEmail: kind === "inbound" ? OWNER : "dana@acme.test",
    subject: `Subject ${id}`, body: `Body ${id}`, labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(T0 + Math.random() * 1000), ...overrides,
  });
}

/** Run ops and return the finished batch. */
async function run(ops: MailboxOp[], wrap?: (p: MailProvider) => MailProvider) {
  const request = await requestMailboxOps(db, { accountId: ACCOUNT, ops });
  if (!request.ok) throw new Error(request.error);
  await drain(wrap);
  return (await getMailboxBatch(db, ACCOUNT, request.batchId))!;
}

/** A provider whose named method throws while `failing()` is true. */
const failOn = (method: keyof MailProvider, failing: (args: any[]) => boolean, message = "provider is down") => (provider: MailProvider): MailProvider =>
  new Proxy(provider, {
    get(target, prop) {
      const value = (target as any)[prop];
      if (typeof value !== "function") return value;
      return (...args: any[]) => {
        if (prop === method && failing(args)) return Promise.reject(new Error(message));
        return value.apply(target, args);
      };
    },
  });

describe("requestMailboxOps", () => {
  it("applies every kind of change to messages and whole conversations, and undo puts all of it back", async () => {
    await put("a");
    await put("b", { labels: ["Old"], starred: true });
    await put("c1", { threadId: "conv", createdAt: new Date(T0) });
    await put("c2", { threadId: "conv", kind: "sent", isRead: true, createdAt: new Date(T0 + 1000) });
    await put("c3", { threadId: "conv", createdAt: new Date(T0 + 2000) });
    await put("cd", { threadId: "conv", kind: "draft", createdAt: new Date(T0 + 3000) });
    const before = await db.query("select * from sandbox_messages order by id");

    const batch = await run([
      { op: "add_label", label: "Work", messageId: "a" },
      { op: "mark_read", messageId: "a" },
      { op: "star", messageId: "a" },
      { op: "remove_label", label: "Old", messageId: "b" },
      { op: "unstar", messageId: "b" },
      { op: "archive", threadId: "conv" },
      { op: "mark_read", threadId: "conv" },
      { op: "add_label", label: "Work", threadId: "conv" },
    ]);
    expect(batch).toMatchObject({ status: "done", total: 8, processed: 8, done: 8, unchanged: 0, failed: 0, undone: 0, undoable: true });
    expect(batch.finishedAt).toBeInstanceOf(Date);
    expect(batch.items!.map((item) => [item.op, item.target.kind, item.status, item.changed])).toEqual([
      ["add_label", "message", "done", 1], ["mark_read", "message", "done", 1], ["star", "message", "done", 1], ["remove_label", "message", "done", 1], ["unstar", "message", "done", 1],
      ["archive", "thread", "done", 3], // every sent and received message of the conversation
      ["mark_read", "thread", "done", 2], // c2 was already read: only what really changed is recorded
      ["add_label", "thread", "done", 3],
    ]);
    expect(await get("a")).toMatchObject({ labels: ["Work"], isRead: true, starred: true });
    expect(await get("b")).toMatchObject({ labels: [], starred: false });
    for (const id of ["c1", "c2", "c3"]) expect(await get(id)).toMatchObject({ archived: true, isRead: true, labels: ["Work"] });
    // A thread change never touches the draft on it.
    expect(await get("cd")).toMatchObject({ archived: false, labels: [] });

    expect(await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id })).toBe(true);
    expect(await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id })).toBe(false); // already being undone
    await drain();
    expect(await db.query("select * from sandbox_messages order by id")).toEqual(before);
    const undone = (await getMailboxBatch(db, ACCOUNT, batch.id))!;
    expect(undone).toMatchObject({ status: "undone", undone: 8, done: 0, undoable: false });
    expect(undone.undoneAt).toBeInstanceOf(Date);
    expect(await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id })).toBe(false); // one-shot
  });

  it("the opposite operations work too, and undo of an undo-style batch restores the state", async () => {
    await put("m", { archived: true, isRead: true, starred: true, labels: ["Work"] });
    const batch = await run([{ op: "unarchive", messageId: "m" }, { op: "mark_unread", messageId: "m" }, { op: "unstar", messageId: "m" }, { op: "remove_label", label: "Work", messageId: "m" }]);
    expect(await get("m")).toMatchObject({ archived: false, isRead: false, starred: false, labels: [] });
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain();
    expect(await get("m")).toMatchObject({ archived: true, isRead: true, starred: true, labels: ["Work"] });
  });

  it("deletes to the trash, out of every list, and puts it back where it was", async () => {
    await put("in", { threadId: "conv", createdAt: new Date(T0) });
    await put("old", { threadId: "conv", archived: true, createdAt: new Date(T0 + 1000) });
    const provider = () => engineFor(db, fakePlanner()).providerFor({ id: ACCOUNT, user_id: "u", provider: "sandbox", email: OWNER, external_id: null, status: "active" });
    const views = async () => Promise.all((["inbox", "all", "trash"] as const).map(async (view) => (await provider().listThreads({ view })).threads.length));
    const before = await db.query("select * from sandbox_messages order by id");
    const batch = await run([{ op: "trash", threadId: "conv" }]);
    expect(batch.items![0]).toMatchObject({ status: "done", changed: 2 });
    expect(await views()).toEqual([0, 0, 1]);
    // Deleting is not archiving: nothing for the app to learn from.
    expect(await db.query("select 1 from sandbox_history")).toHaveLength(0);
    // Coming back from a snooze does not take it out of the trash.
    expect((await run([{ op: "unarchive", threadId: "conv" }])).items![0]).toMatchObject({ status: "unchanged" });
    // A new answer starts the conversation again, without what was thrown away.
    await put("new", { threadId: "conv", createdAt: new Date(T0 + 2000) });
    expect(await views()).toEqual([1, 1, 1]);
    expect((await provider().getThread("conv")).messages.map((message) => message.id)).toEqual(["new"]);
    await db.query("delete from sandbox_messages where id = 'new'");

    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain();
    expect(await db.query("select * from sandbox_messages order by id")).toEqual(before);
    await run([{ op: "trash", threadId: "conv" }]);
    expect((await run([{ op: "untrash", threadId: "conv" }])).items![0]).toMatchObject({ status: "done", changed: 2 });
    expect(await db.query("select * from sandbox_messages order by id")).toEqual(before);
  });

  it("undo leaves alone what the batch did not change", async () => {
    await put("was_archived", { archived: true });
    await put("fresh");
    const batch = await run([{ op: "archive", messageId: "was_archived" }, { op: "archive", messageId: "fresh" }]);
    expect(batch).toMatchObject({ done: 1, unchanged: 1, undoable: true });
    expect(batch.items!.map((item) => item.status)).toEqual(["unchanged", "done"]);
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain();
    expect(await get("was_archived")).toMatchObject({ archived: true }); // it was archived before the batch
    expect(await get("fresh")).toMatchObject({ archived: false });
    expect((await getMailboxBatch(db, ACCOUNT, batch.id))!.items!.map((item) => item.status)).toEqual(["unchanged", "undone"]);
  });

  it("a batch that changed nothing cannot be undone", async () => {
    await put("m", { archived: true });
    const batch = await run([{ op: "archive", messageId: "m" }]);
    expect(batch).toMatchObject({ status: "done", unchanged: 1, undoable: false });
  });

  it("reports each failure on its own item and still does the rest", async () => {
    await put("ok");
    const batch = await run([{ op: "archive", messageId: "missing" }, { op: "archive", messageId: "ok" }, { op: "star", threadId: "no-such-thread" }]);
    expect(batch).toMatchObject({ status: "done", processed: 3, done: 1, failed: 2, undoable: true });
    expect(batch.items!.map((item) => [item.status, item.error])).toEqual([["failed", "Message missing not found"], ["done", null], ["failed", "Thread no-such-thread not found"]]);
    expect(await get("ok")).toMatchObject({ archived: true });
    // The job retried, then gave up: nothing is left in the queue.
    expect(await db.query("select attempts, status from jobs where type = $1", [MAILBOX_JOBS.ops])).toEqual([{ attempts: 5, status: "done" }]);
  });

  it("retries a temporary failure without recording anything twice", async () => {
    await put("a");
    await put("b");
    let failures = 2;
    const batch = await run([{ op: "archive", messageId: "a" }, { op: "star", messageId: "b" }], failOn("star", () => failures-- > 0));
    expect(batch).toMatchObject({ status: "done", done: 2, failed: 0 });
    expect(batch.items!.map((item) => [item.status, item.changed, item.error])).toEqual([["done", 1, null], ["done", 1, null]]);
    expect((await db.query("select attempts from jobs where type = $1", [MAILBOX_JOBS.ops]))[0].attempts).toBe(3);
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain();
    expect(await get("a")).toMatchObject({ archived: false });
    expect(await get("b")).toMatchObject({ starred: false });
  });

  it("after a crash part-way through a conversation, the retry finishes it and undo still restores every message", async () => {
    for (const [index, id] of ["c1", "c2", "c3"].entries()) await put(id, { threadId: "conv", createdAt: new Date(T0 + index * 1000) });
    const request = await requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "archive", threadId: "conv" }] });
    if (!request.ok) throw new Error(request.error);
    // The state a dead worker leaves behind: c1 archived and recorded, c2 archived but NOT recorded, c3 untouched.
    await store().update("c1", { archived: true });
    await store().update("c2", { archived: true });
    await db.query("update mailbox_batches set status = 'running' where id = $1", [request.batchId]);
    await db.query("update mailbox_batch_items set status = 'working', working_on = 'c2', inverses = $2 where batch_id = $1", [request.batchId, JSON.stringify([{ op: "unarchive", messageId: "c1" }])]);

    await drain();
    const batch = (await getMailboxBatch(db, ACCOUNT, request.batchId))!;
    expect(batch).toMatchObject({ status: "done", done: 1 });
    expect(batch.items![0]).toMatchObject({ status: "done", changed: 3 }); // c1 kept, c2 repaired, c3 done now
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain();
    for (const id of ["c1", "c2", "c3"]) expect(await get(id)).toMatchObject({ archived: false });
  });

  it("an undo that partly fails can be asked again and finishes the rest", async () => {
    await put("a");
    await put("b");
    const batch = await run([{ op: "archive", messageId: "a" }, { op: "archive", messageId: "b" }]);
    let down = true;
    await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id });
    await drain(failOn("applyInverse", ([inverse]) => down && inverse.messageId === "a"));
    const partly = (await getMailboxBatch(db, ACCOUNT, batch.id))!;
    expect(partly).toMatchObject({ status: "done", undone: 1, done: 1, undoable: true });
    expect(partly.items![0]).toMatchObject({ status: "done", error: "provider is down" });
    expect(await get("a")).toMatchObject({ archived: true });
    expect(await get("b")).toMatchObject({ archived: false });

    down = false;
    expect(await requestBatchUndo(db, { accountId: ACCOUNT, batchId: batch.id })).toBe(true);
    await drain();
    expect(await getMailboxBatch(db, ACCOUNT, batch.id)).toMatchObject({ status: "undone", undone: 2 });
    expect(await get("a")).toMatchObject({ archived: false });
  });

  it("refuses bad input as a whole and queues nothing", async () => {
    const bad: [any, RegExp][] = [
      [[], /Nothing was selected/],
      [[{ op: "delete", messageId: "a" }], /unknown operation/],
      [[{ op: "archive" }], /either a conversation or a message/],
      [[{ op: "archive", messageId: "a", threadId: "t" }], /either a conversation or a message/],
      [[{ op: "add_label", messageId: "a" }], /label name/],
      [[{ op: "add_label", messageId: "a", label: "  " }], /label name/],
      [[{ op: "archive", messageId: "a" }, { op: "send", messageId: "a" }], /Operation 2/],
      [Array.from({ length: MAX_MAILBOX_OPS + 1 }, () => ({ op: "archive", messageId: "a" })), /At most 500/],
    ];
    for (const [ops, message] of bad) {
      const result = await requestMailboxOps(db, { accountId: ACCOUNT, ops });
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(message) });
    }
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
    expect(await db.query("select 1 from jobs")).toEqual([]);
  });

  it("is scoped to the account: it cannot touch, read or undo another account's mail or batches", async () => {
    await put("mine");
    await put("theirs", {}, OTHER);
    // This account asks for a message that exists only in the other account's mailbox.
    const batch = await run([{ op: "archive", messageId: "theirs" }, { op: "archive", threadId: "t_theirs" }, { op: "archive", messageId: "mine" }]);
    expect(batch.items!.map((item) => item.status)).toEqual(["failed", "failed", "done"]);
    expect(await get("theirs", OTHER)).toMatchObject({ archived: false });

    expect(await getMailboxBatch(db, OTHER, batch.id)).toBeNull();
    expect(await listMailboxBatches(db, OTHER)).toEqual([]);
    expect(await requestBatchUndo(db, { accountId: OTHER, batchId: batch.id })).toBe(false);
    expect((await listMailboxBatches(db, ACCOUNT)).map((entry) => [entry.id, entry.items])).toEqual([[batch.id, undefined]]);
    // Every job names its account, so account export, delete and the failures screen can find it.
    expect((await db.query("select payload->>'accountId' as account from jobs")).every((job) => job.account === ACCOUNT)).toBe(true);
  });

  it("fails the items, rather than hanging, when the mailbox is disconnected", async () => {
    await put("m");
    await db.query("update mail_accounts set status = 'paused' where id = $1", [ACCOUNT]);
    const batch = await run([{ op: "archive", messageId: "m" }]);
    expect(batch).toMatchObject({ status: "done", failed: 1, undoable: false });
    expect(batch.items![0]!.error).toBe("The mailbox is not connected.");
    expect(await get("m")).toMatchObject({ archived: false });
  });
});
