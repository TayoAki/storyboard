import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelSendDraft, createSandboxStore, getDraftRequest, getDraftSend, listDraftSends, mailReaderFor, MAILBOX_JOBS,
  requestDeleteDraft, requestSaveDraft, requestSendDraft, runUntilEmpty, type Db,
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

describe("drafts by hand", () => {
  const save = async (draft: Parameters<typeof requestSaveDraft>[1]["draft"], wrap?: (p: MailProvider) => MailProvider) => {
    const request = await requestSaveDraft(db, { accountId: ACCOUNT, draft });
    if (!request.ok) throw new Error(request.error);
    await drain(wrap);
    return (await getDraftRequest(db, ACCOUNT, request.batchId))!;
  };

  it("saves a new draft with the recipients given, then updates it, and never keeps the text on record", async () => {
    const created = await save({ to: ["Dana@Acme.test"], cc: ["boss@x.test"], subject: "Hello", body: "First version" });
    expect(created).toMatchObject({ kind: "save_draft", status: "done", created: true, error: null });
    const draftId = created.draftId!;
    expect(await get(draftId)).toMatchObject({ kind: "draft", toEmails: ["dana@acme.test"], cc: ["boss@x.test"], subject: "Hello", body: "First version", fromEmail: OWNER });

    const updated = await save({ draftId, to: ["sam@acme.test"], subject: "Hello again", body: "Second version" });
    expect(updated).toMatchObject({ status: "done", created: false, draftId });
    expect(await get(draftId)).toMatchObject({ toEmails: ["sam@acme.test"], cc: [], subject: "Hello again", body: "Second version" });
    expect(await db.query("select 1 from sandbox_messages where kind = 'draft'")).toHaveLength(1);
    // The draft's text was only held until the job ended.
    expect(await db.query("select 1 from mailbox_batches where draft_input is not null")).toEqual([]);
    // The reader can show it; it has no way to change it.
    expect(await mailReaderFor(db, { id: ACCOUNT, user_id: "user_test", provider: "sandbox", email: OWNER, external_id: null, status: "active" }).getDraft(draftId)).toMatchObject({ body: "Second version" });
  });

  it("puts a reply draft on its conversation", async () => {
    await put("c1", { threadId: "conv" });
    const saved = await save({ inReplyToMessageId: "c1", to: ["dana@acme.test"], subject: "Re: Subject c1", body: "On it." });
    expect(await get(saved.draftId!)).toMatchObject({ threadId: "conv", inReplyTo: "c1" });
  });

  it("refuses a draft that is not well formed", async () => {
    const bad: [any, RegExp][] = [
      [{ to: [], subject: "s", body: "b" }, /at least one recipient/],
      [{ to: ["not an address"], subject: "s", body: "b" }, /not an email address/],
      [{ to: ["a@b.test"], cc: ["Dana <dana@acme.test>"], subject: "s", body: "b" }, /not an email address/],
      [{ to: ["a@b.test"], subject: "s", body: "x".repeat(200_001) }, /too long/],
      [{ to: Array.from({ length: 51 }, (_, i) => `p${i}@b.test`), subject: "s", body: "b" }, /at most 50/],
    ];
    for (const [draft, message] of bad) expect(await requestSaveDraft(db, { accountId: ACCOUNT, draft })).toMatchObject({ ok: false, error: expect.stringMatching(message) });
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
  });

  it("creates a draft at most once: an interrupted or failed create ends the request", async () => {
    const request = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["dana@acme.test"], subject: "s", body: "b" } });
    if (!request.ok) throw new Error(request.error);
    await db.query("update mailbox_batches set status = 'working' where id = $1", [request.batchId]); // a worker died mid-create
    await drain();
    expect(await getDraftRequest(db, ACCOUNT, request.batchId)).toMatchObject({ status: "failed", draftId: null, error: expect.stringContaining("Interrupted") });
    expect(await db.query("select 1 from sandbox_messages where kind = 'draft'")).toEqual([]);

    const failed = await save({ to: ["dana@acme.test"], subject: "s", body: "b" }, failOn("saveDraft", () => true));
    expect(failed).toMatchObject({ status: "failed", error: "Could not save the draft: provider is down" });
    expect((await db.query("select attempts from jobs order by id desc limit 1"))[0].attempts).toBe(1); // not retried
  });

  it("retries an update, which is safe to repeat, and reports a draft that is gone", async () => {
    const { draftId } = await save({ to: ["dana@acme.test"], subject: "s", body: "first" });
    let failures = 2;
    expect(await save({ draftId: draftId!, to: ["dana@acme.test"], subject: "s", body: "second" }, failOn("saveDraft", () => failures-- > 0))).toMatchObject({ status: "done", created: false });
    expect(await get(draftId!)).toMatchObject({ body: "second" });
    expect(await save({ draftId: "gone", to: ["dana@acme.test"], subject: "s", body: "x" })).toMatchObject({ status: "failed", error: expect.stringContaining("was not found") });
  });

  it("deletes a draft, treats a missing one as deleted, and stays inside the account", async () => {
    const { draftId } = await save({ to: ["dana@acme.test"], subject: "s", body: "b" });
    await put("their_draft", { kind: "draft" }, OTHER);
    for (const id of [draftId!, "already-gone", "their_draft"]) {
      const request = await requestDeleteDraft(db, { accountId: ACCOUNT, draftId: id });
      if (!request.ok) throw new Error(request.error);
      await drain();
      expect(await getDraftRequest(db, ACCOUNT, request.batchId)).toMatchObject({ kind: "delete_draft", status: "done" });
      expect(await getDraftRequest(db, OTHER, request.batchId)).toBeNull();
    }
    expect(await get(draftId!)).toBeNull();
    expect(await get("their_draft", OTHER)).toMatchObject({ kind: "draft" }); // another account's draft is out of reach
  });
});

describe("requestSendDraft", () => {
  async function draft(body = "Final text") {
    const request = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Offer", body } });
    if (!request.ok) throw new Error(request.error);
    await drain();
    return (await getDraftRequest(db, ACCOUNT, request.batchId))!.draftId!;
  }
  const sentRows = () => db.query("select id, to_emails, cc, subject, body from sandbox_messages where kind = 'sent' order by created_at");
  const send = async (input: Parameters<typeof requestSendDraft>[1]) => {
    const request = await requestSendDraft(db, input);
    if (!request.ok) throw new Error(request.error);
    return request.sendId;
  };

  it("sends the draft exactly as saved, once", async () => {
    const draftId = await draft();
    const sendId = await send({ accountId: ACCOUNT, draftId });
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "queued", draftId, sendAfter: null, messageId: null });
    await drain();
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "sent", messageId: draftId, error: null, finishedAt: expect.any(Date) });
    expect(await sentRows()).toEqual([{ id: draftId, to_emails: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Offer", body: "Final text" }]);

    // Asking again is refused, and running the same job again sends nothing.
    expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId })).toEqual({ ok: false, error: "This draft is already being sent, or was sent." });
    await db.query("update jobs set status = 'queued', run_at = now() where type = $1", [MAILBOX_JOBS.sendDraft]);
    await drain();
    expect(await sentRows()).toHaveLength(1);
    expect((await listDraftSends(db, ACCOUNT, { draftId })).map((entry) => entry.status)).toEqual(["sent"]);
  });

  it("never retries after an interrupted attempt: the send is marked unknown for a person to check", async () => {
    const draftId = await draft();
    const sendId = await send({ accountId: ACCOUNT, draftId });
    await db.query("update mailbox_batches set status = 'sending' where id = $1", [sendId]); // the worker died mid-send
    await drain();
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "unknown", messageId: null, error: expect.stringContaining("Not retried") });
    expect(await sentRows()).toEqual([]);
    expect(await get(draftId)).toMatchObject({ kind: "draft" });
    // Running the job yet again still sends nothing.
    await db.query("update jobs set status = 'queued', run_at = now()");
    await drain();
    expect(await sentRows()).toEqual([]);
    // Only an explicit new request from the person sends it.
    const again = await send({ accountId: ACCOUNT, draftId });
    await drain();
    expect(await getDraftSend(db, ACCOUNT, again)).toMatchObject({ status: "sent" });
    expect(await sentRows()).toHaveLength(1);
  });

  it("a send the provider refuses fails once and is not retried", async () => {
    const draftId = await draft();
    let attempts = 0;
    const sendId = await send({ accountId: ACCOUNT, draftId });
    await drain(failOn("sendDraft", () => { attempts++; return true; }, "Daily sending quota exceeded"));
    expect(attempts).toBe(1);
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "failed", error: "Daily sending quota exceeded" });
    expect(await db.query("select attempts, status from jobs where type = $1", [MAILBOX_JOBS.sendDraft])).toEqual([{ attempts: 1, status: "done" }]);
    expect(await sentRows()).toEqual([]);
  });

  it("waits for sendAfter, and can be cancelled until then", async () => {
    const draftId = await draft();
    const sendAfter = new Date(Date.now() + 30_000);
    const sendId = await send({ accountId: ACCOUNT, draftId, sendAfter });
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "queued", sendAfter });
    await drain(); // not due: the job is not picked up
    expect(await sentRows()).toEqual([]);
    expect((await db.query("select status, run_at from jobs where type = $1", [MAILBOX_JOBS.sendDraft]))[0]).toEqual({ status: "queued", run_at: sendAfter });

    expect(await cancelSendDraft(db, { accountId: OTHER, sendId })).toBe(false); // not theirs to cancel
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(true);
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(false);
    await db.query("update jobs set run_at = now()"); // the time comes
    await drain();
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "cancelled" });
    expect(await sentRows()).toEqual([]);
    expect(await get(draftId)).toMatchObject({ kind: "draft" }); // the draft is still there to edit

    // After a cancel the person can send it again; the delayed one goes out when due.
    const second = await send({ accountId: ACCOUNT, draftId, sendAfter: new Date(Date.now() + 30_000) });
    await db.query("update jobs set run_at = now() where status = 'queued'");
    await drain();
    expect(await getDraftSend(db, ACCOUNT, second)).toMatchObject({ status: "sent" });
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId: second })).toBe(false); // too late
  });

  it("allows one live send per draft and refuses delays over the limit", async () => {
    const draftId = await draft();
    await send({ accountId: ACCOUNT, draftId, sendAfter: new Date(Date.now() + 60_000) });
    expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId })).toMatchObject({ ok: false });
    expect(await requestDeleteDraft(db, { accountId: ACCOUNT, draftId })).toEqual({ ok: false, error: "This draft is about to be sent. Cancel the send first." });
    expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId: "another", sendAfter: new Date(Date.now() + 25 * 3600_000) })).toMatchObject({ ok: false, error: expect.stringContaining("24 hours") });
    expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId: "another", sendAfter: new Date("nonsense") })).toMatchObject({ ok: false });
    expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId: "" })).toMatchObject({ ok: false });
    expect(await db.query("select 1 from mailbox_batches where kind = 'send_draft'")).toHaveLength(1);
  });

  it("is scoped to the account: another account cannot send, see or cancel it, and a foreign draft is not found", async () => {
    const draftId = await draft();
    // The other account asks to send this account's draft: its own mailbox has no such draft.
    const foreign = await requestSendDraft(db, { accountId: OTHER, draftId });
    if (!foreign.ok) throw new Error(foreign.error);
    await drain();
    expect(await getDraftSend(db, OTHER, foreign.sendId)).toMatchObject({ status: "failed", error: expect.stringContaining("was not found") });
    expect(await getDraftSend(db, ACCOUNT, foreign.sendId)).toBeNull();
    expect(await get(draftId)).toMatchObject({ kind: "draft" });
    expect(await sentRows()).toEqual([]);
    expect(await listDraftSends(db, ACCOUNT)).toEqual([]);
  });

  it("does not go through rule policy and writes no decision or action row", async () => {
    const draftId = await draft();
    await send({ accountId: ACCOUNT, draftId });
    await drain();
    expect(await db.query("select 1 from decisions")).toEqual([]);
    expect(await db.query("select 1 from actions_log")).toEqual([]);
    // It is logged in the batch table instead.
    expect(await db.query("select kind, status from mailbox_batches order by created_at")).toEqual([{ kind: "save_draft", status: "done" }, { kind: "send_draft", status: "sent" }]);
  });

  it("fails without sending when the mailbox is disconnected", async () => {
    const draftId = await draft();
    const sendId = await send({ accountId: ACCOUNT, draftId });
    await db.query("update mail_accounts set status = 'paused' where id = $1", [ACCOUNT]);
    await drain();
    expect(await getDraftSend(db, ACCOUNT, sendId)).toMatchObject({ status: "failed", error: "The mailbox is not connected." });
    expect(await sentRows()).toEqual([]);
  });
});
