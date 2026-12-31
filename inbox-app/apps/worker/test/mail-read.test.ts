import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  buildSampleMail, countLabels, createSandboxStore, fillSandboxWithSamples, getAccount, getMailboxBatch, getMailThread, listMailThreads, mailReaderFor, requestBatchUndo, requestMailboxOps, ruleMarkers, runUntilEmpty,
  threadDecisions, type Db, type MailboxOp,
} from "@app/db";
import type { MailProvider, SandboxMessage } from "@app/mail";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

/**
 * The mail screen's reads and changes, end to end through the worker: what
 * the list shows before a change, after the worker has made it, and after undo.
 */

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
const drain = (wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
const account = async (id = ACCOUNT) => (await getAccount(db, id))!;
let tick = 0;
async function put(id: string, overrides: Partial<SandboxMessage> = {}, owner = ACCOUNT) {
  const kind = overrides.kind ?? "inbound";
  await createSandboxStore(db, owner).insert({
    id, threadId: `t_${id}`, kind, fromName: null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER, toEmail: kind === "inbound" ? OWNER : "dana@acme.test",
    subject: `Subject ${id}`, body: `Body ${id}`, labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(T0 + 60_000 * tick++), ...overrides,
  });
}
const view = async (name: "inbox" | "archived" | "starred" | "all", extra: { label?: string; unreadOnly?: boolean } = {}) =>
  (await listMailThreads(db, await account(), { view: name, limit: 100, ...extra })).threads.map((thread) => thread.threadId);
async function change(ops: MailboxOp[], wrap?: (p: MailProvider) => MailProvider) {
  const request = await requestMailboxOps(db, { accountId: ACCOUNT, ops });
  if (!request.ok) throw new Error(request.error);
  await drain(wrap);
  return (await getMailboxBatch(db, ACCOUNT, request.batchId))!;
}
async function undo(batchId: string) {
  expect(await requestBatchUndo(db, { accountId: ACCOUNT, batchId })).toBe(true);
  await drain();
  return (await getMailboxBatch(db, ACCOUNT, batchId))!;
}

describe("changes from the mail screen", () => {
  it("archives a selection of conversations out of the inbox, and undo brings them back", async () => {
    await put("a");
    await put("b1", { threadId: "t_b" });
    await put("b2", { threadId: "t_b", kind: "sent", isRead: true });
    await put("b3", { threadId: "t_b" });
    await put("c");
    expect(await view("inbox")).toEqual(["t_c", "t_b", "t_a"]);

    const batch = await change([{ op: "archive", threadId: "t_a" }, { op: "archive", threadId: "t_b" }]);
    expect(batch).toMatchObject({ status: "done", total: 2, done: 2, failed: 0, undoable: true });
    expect(batch.items!.map((item) => item.changed)).toEqual([1, 3]); // a conversation target covers sent messages too
    expect(await view("inbox")).toEqual(["t_c"]);
    expect(await view("archived")).toEqual(["t_b", "t_a"]);

    expect(await undo(batch.id)).toMatchObject({ status: "undone", undone: 2 });
    expect(await view("inbox")).toEqual(["t_c", "t_b", "t_a"]);
    expect(await view("archived")).toEqual([]);
  });

  it("marks read and unread, stars, and labels with a new or existing label; each undoes cleanly", async () => {
    await put("a");
    await put("b", { labels: ["Work"] });
    const before = await db.query("select id, labels, archived, is_read, starred from sandbox_messages order by id");

    const read = await change([{ op: "mark_read", threadId: "t_a" }, { op: "mark_read", threadId: "t_b" }]);
    expect(await view("inbox", { unreadOnly: true })).toEqual([]);
    const star = await change([{ op: "star", threadId: "t_a" }]);
    expect(await view("starred")).toEqual(["t_a"]);
    const label = await change([{ op: "add_label", label: "Brand new", threadId: "t_a" }, { op: "add_label", label: "Work", threadId: "t_b" }]);
    expect(label.items!.map((item) => item.status)).toEqual(["done", "unchanged"]);
    expect(await view("all", { label: "Brand new" })).toEqual(["t_a"]);
    expect((await mailReaderFor(db, await account()).listLabels()).map((entry) => entry.name)).toEqual(["Brand new", "Work"]);
    const unlabel = await change([{ op: "remove_label", label: "Work", threadId: "t_b" }]);
    expect(await view("all", { label: "Work" })).toEqual([]);
    const unread = await change([{ op: "mark_unread", threadId: "t_a" }]);
    expect(await view("inbox", { unreadOnly: true })).toEqual(["t_a"]);

    for (const batch of [unread, unlabel, label, star, read]) expect((await undo(batch.id)).status).toBe("undone");
    expect(await db.query("select id, labels, archived, is_read, starred from sandbox_messages order by id")).toEqual(before);
  });

  it("opening a conversation is a one-item “mark read” that can be put back like any other", async () => {
    await put("m1", { threadId: "conv" });
    await put("m2", { threadId: "conv", kind: "sent", isRead: true });
    await put("m3", { threadId: "conv" });
    const batch = await change([{ op: "mark_read", threadId: "conv" }]);
    expect(batch).toMatchObject({ status: "done", done: 1, undoable: true });
    expect(batch.items![0]!.changed).toBe(2);
    // Opening it again changes nothing, so there is nothing to undo.
    expect(await change([{ op: "mark_read", threadId: "conv" }])).toMatchObject({ status: "done", unchanged: 1, undoable: false });
    await undo(batch.id);
    expect((await listMailThreads(db, await account(), { view: "inbox" })).threads[0]!.unread).toBe(true);
  });

  it("reports a conversation that fails on its own and still changes the rest", async () => {
    await put("ok1");
    await put("bad");
    await put("ok2");
    const failing = (provider: MailProvider): MailProvider =>
      new Proxy(provider, { get: (target, prop) => (prop === "archive" ? (id: string) => (id === "bad" ? Promise.reject(new Error("The mailbox refused this message")) : target.archive(id)) : (target as any)[prop].bind?.(target) ?? (target as any)[prop]) });
    const batch = await change([{ op: "archive", threadId: "t_ok1" }, { op: "archive", threadId: "t_bad" }, { op: "archive", threadId: "t_ok2" }], failing);
    expect(batch).toMatchObject({ status: "done", done: 2, failed: 1, undoable: true });
    expect(batch.items![1]).toMatchObject({ status: "failed", error: expect.stringContaining("refused") });
    expect(await view("inbox")).toEqual(["t_bad"]);
    await undo(batch.id);
    expect(await view("inbox")).toEqual(["t_ok2", "t_bad", "t_ok1"]);
  });

  it("cannot reach another account's conversation: the item fails as not found and their mail is untouched", async () => {
    await put("mine");
    await put("theirs", {}, OTHER);
    const batch = await change([{ op: "archive", threadId: "t_theirs" }, { op: "star", messageId: "theirs" }, { op: "archive", threadId: "t_mine" }]);
    expect(batch.items!.map((item) => item.status)).toEqual(["failed", "failed", "done"]);
    expect(batch.items![0]!.error).toMatch(/not found/i);
    expect(await createSandboxStore(db, OTHER).get("theirs")).toMatchObject({ archived: false, starred: false });
    expect(await requestBatchUndo(db, { accountId: OTHER, batchId: batch.id })).toBe(false);
    expect(await getMailThread(db, await account(), "t_theirs")).toBeNull();
    expect((await getMailThread(db, await account(OTHER), "t_theirs"))!.thread.messages).toHaveLength(1);
  });
});

describe("what the list and reader show", () => {
  it("filters unread across more than one provider page and keeps paging to the end", async () => {
    for (let index = 0; index < 230; index++) await put(`n${String(index).padStart(3, "0")}`, { isRead: index % 10 !== 0 });
    const reader = await account();
    const seen: string[] = [];
    let cursor: string | undefined;
    let calls = 0;
    do {
      const page = await listMailThreads(db, reader, { view: "inbox", unreadOnly: true, cursor, limit: 5 });
      expect(page.threads.every((thread) => thread.unread)).toBe(true);
      seen.push(...page.threads.map((thread) => thread.threadId));
      cursor = page.nextCursor ?? undefined;
      calls++;
    } while (cursor && calls < 10);
    expect(cursor).toBeUndefined();
    expect(seen).toHaveLength(23);
    expect(new Set(seen).size).toBe(23);
    expect(seen[0]).toBe("t_n220");
  });

  it("marks a conversation a rule acted on and lists the decision with its actions", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }] });
    const acted = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Paid." });
    const ignored = await deliver(db, { from: "dana@acme.test", subject: "Lunch?", body: "Friday?" });
    await drain();

    expect(await ruleMarkers(db, ACCOUNT, [`t_${acted}`, `t_${ignored}`, "t_unknown"])).toEqual(new Map([[`t_${acted}`, "done"]]));
    const archived = await listMailThreads(db, await account(), { view: "archived" });
    expect(archived.threads).toEqual([expect.objectContaining({ threadId: `t_${acted}`, acted: "done", labels: ["Receipts"] })]);
    expect((await listMailThreads(db, await account(), { view: "inbox" })).threads).toEqual([expect.objectContaining({ threadId: `t_${ignored}`, acted: null })]);

    const thread = (await getMailThread(db, await account(), `t_${acted}`))!;
    expect(thread.decisions).toHaveLength(1);
    expect(thread.decisions[0]).toMatchObject({ messageId: acted, matches: [{ ruleName: "Receipts", source: "static" }], status: "applied" });
    expect(thread.decisions[0]!.actions.map((action) => [action.type, action.status])).toEqual([["label", "applied"], ["archive", "applied"]]);
    expect((await getMailThread(db, await account(), `t_${ignored}`))!.decisions[0]).toMatchObject({ matches: [], status: "no_match", actions: [] });
    expect(await threadDecisions(db, OTHER, `t_${acted}`, [acted])).toEqual([]);
  });

  it("lists every rule that matched, and an action that is due later", async () => {
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, continueMatching: true, actions: [{ type: "label", params: { label: "Receipts" } }] });
    await addRule(db, { name: "Tidy later", conditions: { from: "@shop.test" }, actions: [{ type: "archive", delayMinutes: 60 }] });
    const both = await deliver(db, { from: "billing@shop.test", subject: "Your receipt", body: "Paid." });
    const later = await deliver(db, { from: "news@shop.test", subject: "Sale", body: "Now on." });
    await drain();
    const [decision] = (await getMailThread(db, await account(), `t_${both}`))!.decisions;
    expect(decision!.matches.map((match) => match.ruleName)).toEqual(["Receipts", "Tidy later"]);
    expect(decision!.actions.map((action) => [action.ruleName, action.type, action.status])).toEqual([["Receipts", "label", "applied"], ["Tidy later", "archive", "scheduled"]]);
    expect(Date.parse(decision!.actions[1]!.runAt!)).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(await ruleMarkers(db, ACCOUNT, [`t_${both}`, `t_${later}`])).toEqual(new Map([[`t_${both}`, "done"], [`t_${later}`, "scheduled"]]));
  });

  it("counts conversations per label, and says when it stopped early", async () => {
    await put("a", { labels: ["Work", "Later"] });
    await put("a2", { threadId: "t_a", labels: ["Work"] });
    await put("b", { labels: ["Work"], isRead: true });
    await put("theirs", { labels: ["Private"] }, OTHER);
    const reader = mailReaderFor(db, await account());
    expect(await countLabels(reader, { maxPages: 5 })).toEqual({ labels: [{ name: "Later", conversations: 1, unread: 1 }, { name: "Work", conversations: 2, unread: 1 }], scanned: 2, complete: true });
    for (let index = 0; index < 120; index++) await put(`n${index}`, { labels: ["Many"] });
    const early = await countLabels(reader, { maxPages: 1 });
    expect(early).toMatchObject({ scanned: 100, complete: false });
    expect(early.labels.find((label) => label.name === "Many")!.conversations).toBe(100);
  });

  it("shows a rule waiting for approval", async () => {
    await addRule(db, { name: "Ask first", trustLevel: "suggest", conditions: { subject: "invoice" }, actions: [{ type: "archive" }] });
    const id = await deliver(db, { from: "billing@shop.test", subject: "Invoice 12", body: "Due." });
    await drain();
    expect((await listMailThreads(db, await account(), { view: "inbox" })).threads[0]).toMatchObject({ threadId: `t_${id}`, acted: "waiting" });
  });
});

describe("sample mail", () => {
  it("is the same for the same seed, and varied", () => {
    const now = new Date("2026-12-31T12:00:00Z");
    const first = buildSampleMail(OWNER, { threads: 300, seed: 7, now, run: "r" });
    expect(buildSampleMail(OWNER, { threads: 300, seed: 7, now, run: "r" })).toEqual(first);
    expect(buildSampleMail(OWNER, { threads: 300, seed: 8, now, run: "r" })).not.toEqual(first);
    const threads = new Map<string, SandboxMessage[]>();
    for (const message of first) threads.set(message.threadId, [...(threads.get(message.threadId) ?? []), message]);
    expect(threads.size).toBe(300);
    expect(new Set(first.map((message) => message.id)).size).toBe(first.length);
    expect([...threads.values()].filter((messages) => messages.length > 1).length).toBeGreaterThan(40);
    expect(new Set(first.map((message) => message.kind))).toEqual(new Set(["inbound", "sent", "draft"]));
    expect(new Set(first.flatMap((message) => message.labels)).size).toBeGreaterThanOrEqual(5);
    expect(first.some((message) => message.kind === "inbound" && !message.isRead)).toBe(true);
    expect(first.some((message) => message.kind === "inbound" && message.isRead)).toBe(true);
    expect(first.some((message) => message.archived)).toBe(true);
    expect(first.some((message) => message.starred)).toBe(true);
    // Nothing is dated in the future, messages of a conversation are in order, and every address is on a reserved test domain.
    expect(first.every((message) => message.createdAt.getTime() <= now.getTime())).toBe(true);
    for (const messages of threads.values()) expect(messages.map((message) => message.createdAt.getTime())).toEqual([...messages.map((message) => message.createdAt.getTime())].sort((a, b) => a - b));
    expect(first.every((message) => [message.fromEmail, message.toEmail, ...(message.cc ?? [])].every((address) => address === OWNER || address.endsWith(".test")))).toBe(true);
  });

  it("goes into a sandbox mailbox without any job, event or decision, and never into another account", async () => {
    const result = await fillSandboxWithSamples(db, await account(), { threads: 120, seed: 3 });
    expect(result).toMatchObject({ ok: true, threads: 120 });
    expect(await drain()).toBe(0);
    expect(await db.query("select 1 from decisions")).toHaveLength(0);
    expect(await db.query("select 1 from sandbox_messages where mail_account_id <> $1", [ACCOUNT])).toHaveLength(0);
    const all = await listMailThreads(db, await account(), { view: "all", limit: 100 });
    expect(all.threads).toHaveLength(100);
    expect(all.nextCursor).not.toBeNull();
    // A conversation from the samples can be changed and put back like any other.
    const target = (await view("inbox"))[0]!;
    const batch = await change([{ op: "archive", threadId: target }]);
    expect(await view("inbox")).not.toContain(target);
    await undo(batch.id);
    expect((await view("inbox"))[0]).toBe(target);
  });

  it("is refused for an account that is not a sandbox", async () => {
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect(await fillSandboxWithSamples(db, await account(), { threads: 20 })).toEqual({ ok: false, error: expect.stringMatching(/sandbox/) });
    expect(await db.query("select 1 from sandbox_messages")).toHaveLength(0);
  });
});
