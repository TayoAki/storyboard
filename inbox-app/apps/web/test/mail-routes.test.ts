import { createSandboxStore, getMailboxBatch, MAILBOX_JOBS, OPENED_CAPTION, requestMailboxOps, type Db } from "@app/db";
import type { SandboxMessage } from "@app/mail";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as batchRoute } from "@/app/api/mail/batches/[id]/route";
import { POST as undoRoute } from "@/app/api/mail/batches/[id]/undo/route";
import { GET as batchesRoute } from "@/app/api/mail/batches/route";
import { GET as labelsRoute } from "@/app/api/mail/labels/route";
import { POST as opsRoute } from "@/app/api/mail/ops/route";
import { POST as sampleRoute } from "@/app/api/mail/sample/route";
import { GET as threadRoute } from "@/app/api/mail/threads/[id]/route";
import { GET as threadsRoute } from "@/app/api/mail/threads/route";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, addAction, call, jobsOfType, OTHER, OWNER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); });
afterAll(() => db.close());

const T0 = Date.parse("2026-06-01T09:00:00Z");
let tick = 0;
async function put(id: string, overrides: Partial<SandboxMessage> = {}, account = ACCOUNT) {
  const kind = overrides.kind ?? "inbound";
  await createSandboxStore(db, account).insert({
    id, threadId: `t_${id}`, kind, fromName: kind === "inbound" ? "Dana Whitfield" : null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER, toEmail: kind === "inbound" ? OWNER : "dana@acme.test",
    subject: `Subject ${id}`, body: `Body of ${id}`, labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(T0 + 60_000 * tick++), ...overrides,
  });
}
const list = (query = "") => call(threadsRoute, { url: `/api/mail/threads${query}` });
const idsOf = (result: { json: any }) => result.json.threads.map((thread: any) => thread.threadId);

describe("GET /api/mail/threads", () => {
  it("lists this account's conversations, newest first, never another account's", async () => {
    await put("a");
    await put("b", { isRead: true, labels: ["Work"], starred: true });
    await put("mine_sent", { kind: "sent" });
    await put("theirs", {}, OTHER);
    const result = await list();
    expect(result.status).toBe(200);
    expect(idsOf(result)).toEqual(["t_b", "t_a"]);
    expect(result.json.threads[0]).toMatchObject({ subject: "Subject b", unread: false, starred: true, labels: ["Work"], hasDraft: false, acted: null, messageCount: 1 });
    expect(result.json.threads[0].participants).toEqual([{ name: "Dana Whitfield", email: "dana@acme.test" }]);
    expect(result.json.nextCursor).toBeNull();
    expect(result.json.mailbox).toBe(ACCOUNT);
    const theirs = await call(threadsRoute, { url: "/api/mail/threads", as: "other" });
    expect([idsOf(theirs), theirs.json.mailbox]).toEqual([["t_theirs"], OTHER]);
    expect((await call(threadsRoute, { url: "/api/mail/threads", as: "nobody" })).status).toBe(401);
    expect(idsOf(await list("?view=all"))).toEqual(["t_mine_sent", "t_b", "t_a"]);
    expect(idsOf(await list("?view=sent"))).toEqual(["t_mine_sent"]);
    expect(idsOf(await list("?view=starred"))).toEqual(["t_b"]);
    expect(idsOf(await list("?view=all&label=Work"))).toEqual(["t_b"]);
    expect(idsOf(await list("?unread=1"))).toEqual(["t_a"]);
    expect(idsOf(await list("?q=body%20of%20A"))).toEqual(["t_a"]);
    expect(idsOf(await list("?q=theirs&view=all"))).toEqual([]);
  });

  it("pages with the mailbox's cursor", async () => {
    for (let index = 0; index < 5; index++) await put(`p${index}`);
    const first = await list("?limit=2");
    expect(idsOf(first)).toEqual(["t_p4", "t_p3"]);
    const second = await list(`?limit=2&cursor=${encodeURIComponent(first.json.nextCursor)}`);
    expect(idsOf(second)).toEqual(["t_p2", "t_p1"]);
    const third = await list(`?limit=2&cursor=${encodeURIComponent(second.json.nextCursor)}`);
    expect(idsOf(third)).toEqual(["t_p0"]);
    expect(third.json.nextCursor).toBeNull();
  });

  it("marks conversations a rule acted on", async () => {
    const done = await addAction(db, ACCOUNT, { status: "applied" });
    const waiting = await addAction(db, ACCOUNT);
    await addAction(db, OTHER, { status: "applied" });
    await put("plain");
    const byId = Object.fromEntries((await list()).json.threads.map((thread: any) => [thread.threadId, thread.acted]));
    expect(byId).toEqual({ [`t_${done.messageId}`]: "done", [`t_${waiting.messageId}`]: "waiting", t_plain: null });
  });

  it("does not say a rule acted when nothing came of it, and tells failed and scheduled apart", async () => {
    const made: Record<string, string> = {};
    for (const status of ["rejected", "skipped", "cancelled", "scheduled", "failed", "unknown", "undone"]) made[status] = (await addAction(db, ACCOUNT, { status })).messageId;
    const byId = Object.fromEntries((await list()).json.threads.map((thread: any) => [thread.threadId, thread.acted]));
    expect(Object.fromEntries(Object.entries(made).map(([status, id]) => [status, byId[`t_${id}`]]))).toEqual({ rejected: null, skipped: null, cancelled: null, scheduled: "scheduled", failed: "failed", unknown: "failed", undone: "done" });
  });

  it("refuses a view, limit or cursor it does not know", async () => {
    expect((await list("?view=trash")).status).toBe(400);
    expect((await list("?limit=1000")).status).toBe(400);
    expect((await list("?unread=yes")).status).toBe(400);
    expect((await list(`?label=${"x".repeat(101)}`)).status).toBe(400);
    const bad = await list("?cursor=not-a-cursor");
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/no longer available/);
  });
});

describe("GET /api/mail/threads/[id]", () => {
  it("returns the messages in order, drafts, and the app's decisions", async () => {
    await put("m1", { threadId: "conv", body: "First <b>message</b>" });
    await put("m2", { threadId: "conv", kind: "sent", isRead: true });
    await put("d1", { threadId: "conv", kind: "draft", body: "Unfinished" });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, rule_name, source, reason, confidence, status) values ('dec1', $1, 'm1', 'conv', 'dana@acme.test', 'S', 'Receipts', 'static', 'Matched the subject', null, 'applied')", [ACCOUNT]);
    await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason) values ('act1', 'dec1', 0, 'label', 1, '{\"label\":\"Receipts\"}', 'applied', 'ok')");
    const result = await call(threadRoute, { params: { id: "conv" } });
    expect(result.status).toBe(200);
    expect(result.json.thread.messages.map((message: any) => [message.id, message.isOutbound])).toEqual([["m1", false], ["m2", true]]);
    expect(result.json.thread.messages[0].bodyText).toBe("First <b>message</b>");
    expect(result.json.thread.drafts.map((draft: any) => draft.draftId)).toEqual(["d1"]);
    expect(result.json.decisions).toEqual([expect.objectContaining({ id: "dec1", messageId: "m1", matches: [{ ruleId: null, ruleName: "Receipts", source: "static", reason: "Matched the subject", confidence: null, origin: null }], status: "applied", actions: [expect.objectContaining({ id: "act1", type: "label", status: "applied", params: { label: "Receipts" } })] })]);
  });

  it("answers not found for another account's conversation, and for one that does not exist", async () => {
    await put("x", { threadId: "theirs" }, OTHER);
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dec_other', $1, 'x', 'theirs', 'a@b.test', 'S', 'r', 'applied')", [OTHER]);
    expect((await call(threadRoute, { params: { id: "theirs" } })).status).toBe(404);
    expect((await call(threadRoute, { params: { id: "nope" } })).status).toBe(404);
    expect((await call(threadRoute, { params: { id: "x".repeat(301) } })).status).toBe(404);
  });

  it("never shows another account's decision, even on a conversation with the same id", async () => {
    await put("mine", { threadId: "shared" });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dec_other', $1, 'mine', 'shared', 'a@b.test', 'S', 'r', 'applied')", [OTHER]);
    expect((await call(threadRoute, { params: { id: "shared" } })).json.decisions).toEqual([]);
  });
});

describe("GET /api/mail/labels", () => {
  it("lists this account's labels only", async () => {
    await put("a", { labels: ["Work", "Later"] });
    await put("b", { labels: ["Private"] }, OTHER);
    expect((await call(labelsRoute)).json.labels.map((label: any) => label.name)).toEqual(["Later", "Work"]);
  });
});

describe("POST /api/mail/ops", () => {
  it("queues one batch for the worker and changes nothing itself", async () => {
    await put("a");
    await put("b");
    const result = await call(opsRoute, { body: { action: "archive", threadIds: ["t_a", "t_b", "t_a"] } });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: true, count: 2 });
    const batch = await getMailboxBatch(db, ACCOUNT, result.json.batchId);
    expect(batch).toMatchObject({ status: "queued", total: 2, label: "Archived 2 conversations" });
    expect(batch!.items!.map((item) => [item.op, item.target])).toEqual([["archive", { kind: "thread", id: "t_a" }], ["archive", { kind: "thread", id: "t_b" }]]);
    const jobs = await jobsOfType(db, MAILBOX_JOBS.ops);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toEqual({ accountId: ACCOUNT, batchId: result.json.batchId });
    expect((await createSandboxStore(db, ACCOUNT).get("a"))!.archived).toBe(false);
  });

  it("carries the label for label changes and captions the batch", async () => {
    const result = await call(opsRoute, { body: { action: "add_label", threadIds: ["t_a"], label: "  Work  " } });
    const batch = await getMailboxBatch(db, ACCOUNT, result.json.batchId);
    expect(batch).toMatchObject({ label: "Labelled 1 conversation “Work”" });
    expect(batch!.items![0]).toMatchObject({ op: "add_label", label: "Work" });
  });

  it("refuses a body it cannot use, and queues nothing", async () => {
    const refused = [
      {}, { action: "archive" }, { action: "archive", threadIds: [] }, { action: "delete", threadIds: ["t"] }, { action: "send", threadIds: ["t"] },
      { action: "archive", threadIds: [""] }, { action: "archive", threadIds: ["x".repeat(301)] }, { action: "archive", threadIds: "t_a" },
      { action: "archive", threadIds: Array.from({ length: 501 }, (_, index) => `t${index}`) },
      { action: "add_label", threadIds: ["t"] }, { action: "add_label", threadIds: ["t"], label: "   " }, { action: "remove_label", threadIds: ["t"], label: "x".repeat(101) },
      { action: "archive", threadIds: ["t", "u"], opened: true }, { action: "star", threadIds: ["t"], opened: true },
    ];
    for (const body of refused) expect((await call(opsRoute, { body })).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect((await call(opsRoute, { raw: "not json" })).status).toBe(400);
    expect(await jobsOfType(db, MAILBOX_JOBS.ops)).toHaveLength(0);
    expect(await db.query("select 1 from mailbox_batches")).toHaveLength(0);
  });

  it("keeps the “mark read” of opening a conversation out of the recent changes list", async () => {
    const opened = await call(opsRoute, { body: { action: "mark_read", threadIds: ["t_a"], opened: true } });
    const byHand = await call(opsRoute, { body: { action: "mark_read", threadIds: ["t_a"] } });
    expect((await getMailboxBatch(db, ACCOUNT, opened.json.batchId))!.label).toBe(OPENED_CAPTION);
    expect((await call(batchesRoute)).json.batches.map((batch: any) => batch.id)).toEqual([byHand.json.batchId]);
  });
});

describe("batches", () => {
  const otherBatch = async () => {
    const request = await requestMailboxOps(db, { accountId: OTHER, ops: [{ op: "archive", threadId: "t_x" }], label: "Theirs" });
    if (!request.ok) throw new Error(request.error);
    return request.batchId;
  };

  it("shows a batch's progress and items to its own account only", async () => {
    const mine = await call(opsRoute, { body: { action: "star", threadIds: ["t_a"] } });
    const theirs = await otherBatch();
    const result = await call(batchRoute, { params: { id: mine.json.batchId } });
    expect(result.status).toBe(200);
    expect(result.json.batch).toMatchObject({ id: mine.json.batchId, status: "queued", total: 1, processed: 0, undoable: false });
    expect(result.json.batch.items).toHaveLength(1);
    expect((await call(batchRoute, { params: { id: theirs } })).status).toBe(404);
    expect((await call(batchRoute, { params: { id: "mb_nope" } })).status).toBe(404);
    expect((await call(batchesRoute)).json.batches.map((batch: any) => batch.id)).toEqual([mine.json.batchId]);
  });

  it("queues an undo for a finished batch, once", async () => {
    const mine = await call(opsRoute, { body: { action: "star", threadIds: ["t_a"] } });
    const id = mine.json.batchId;
    const early = await call(undoRoute, { params: { id }, method: "POST" });
    expect(early.status).toBe(409);
    expect(early.json.error).toMatch(/still being made/);
    await db.query("update mailbox_batches set status = 'done' where id = $1", [id]);
    expect((await call(undoRoute, { params: { id }, method: "POST" })).status).toBe(200);
    expect(await jobsOfType(db, MAILBOX_JOBS.undo)).toHaveLength(1);
    const again = await call(undoRoute, { params: { id }, method: "POST" });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/being undone/);
    expect(await jobsOfType(db, MAILBOX_JOBS.undo)).toHaveLength(1);
  });

  it("refuses to undo another account's batch", async () => {
    const theirs = await otherBatch();
    await db.query("update mailbox_batches set status = 'done' where id = $1", [theirs]);
    expect((await call(undoRoute, { params: { id: theirs }, method: "POST" })).status).toBe(404);
    expect((await call(undoRoute, { params: { id: "mb_nope" }, method: "POST" })).status).toBe(404);
    expect(await jobsOfType(db, MAILBOX_JOBS.undo)).toHaveLength(0);
    expect((await db.query("select status from mailbox_batches where id = $1", [theirs]))[0].status).toBe("done");
  });
});

describe("POST /api/mail/sample", () => {
  it("adds sample conversations to the sandbox mailbox without running rules on them", async () => {
    const result = await call(sampleRoute, { body: { threads: 40 } });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ ok: true, threads: 40 });
    const rows = await db.query("select mail_account_id, kind, count(*)::int as n from sandbox_messages group by 1, 2");
    expect(rows.every((row) => row.mail_account_id === ACCOUNT)).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.n, 0)).toBe(result.json.messages);
    expect(await db.query("select 1 from jobs")).toHaveLength(0);
    expect(await db.query("select 1 from inbound_events")).toHaveLength(0);
    expect(await db.query("select 1 from decisions")).toHaveLength(0);
    // A second fill adds a new set instead of colliding with the first.
    expect((await call(sampleRoute, { body: { threads: 10 } })).status).toBe(200);
    expect((await list("?view=all&limit=100")).json.threads).toHaveLength(50);
    const page = await list("?limit=100");
    expect(page.json.threads.length).toBeGreaterThan(5);
    expect(page.json.threads.some((thread: any) => thread.unread)).toBe(true);
  });

  it("uses a default size, and refuses sizes out of range", async () => {
    expect((await call(sampleRoute, { body: { threads: 5 } })).status).toBe(400);
    expect((await call(sampleRoute, { body: { threads: 100000 } })).status).toBe(400);
    expect((await call(sampleRoute, { body: { threads: "many" } })).status).toBe(400);
    expect(await db.query("select 1 from sandbox_messages")).toHaveLength(0);
    expect((await call(sampleRoute, { method: "POST" })).json.threads).toBe(300);
  });

  it("is refused for an account on a real mailbox", async () => {
    await reset(db, "composio");
    const result = await call(sampleRoute, { body: { threads: 20 } });
    expect(result.status).toBe(403);
    expect(await db.query("select 1 from sandbox_messages")).toHaveLength(0);
  });
});

describe("a real mailbox that is not connected", () => {
  it("answers with a plain error instead of failing", async () => {
    await reset(db, "composio");
    const result = await list();
    expect(result.status).toBe(502);
    expect(result.json.error).toMatch(/could not be read/);
    expect((await call(labelsRoute)).status).toBe(502);
  });
});

describe("nav badge", () => {
  it("counts unread conversations in this account's inbox", async () => {
    await put("u1");
    await put("u2", { threadId: "t_u1" });
    await put("u3");
    await put("read", { isRead: true });
    await put("archived", { archived: true });
    await put("sent", { kind: "sent" });
    await put("theirs", {}, OTHER);
    await put("junk");
    await createSandboxStore(db, ACCOUNT).update("junk", { spam: true });
    expect((await navBadges(ACCOUNT, db)).mail).toEqual({ count: 2, label: "unread conversations in your inbox", tone: "info" });
  });
});
