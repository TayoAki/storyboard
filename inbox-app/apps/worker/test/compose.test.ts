import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelSendDraft, countSendsToCheck, createSandboxStore, discardComposerDraft, getComposerSave, getComposeSettings, getOutboxItem, listOutbox, MAILBOX_JOBS,
  requestComposedSend, rescheduleSend, resolveUnknownSend, runUntilEmpty, saveComposerDraft, saveComposeSettings, type ComposerSaveResult, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email) values ('user_other', 'other@x.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'user_other', 'sandbox', 'other@x.test')", [OTHER]);
});
afterAll(() => db.close());

const OTHER = "acct_other";
const COMPOSER = "composer-0001";
const drain = (wrap?: (p: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
const drafts = () => db.query("select id, to_emails, subject, body from sandbox_messages where kind = 'draft' order by created_at");
const sentMail = () => db.query("select id, to_emails, subject, body from sandbox_messages where kind = 'sent' order by created_at");
const text = (body: string, to = ["dana@acme.test"]) => ({ to, cc: [], subject: "Offer", body });
const summary = { to: ["dana@acme.test"], cc: [], subject: "Offer" };
const due = () => db.query("update jobs set run_at = now() where status = 'queued'");
/** Run a queued-or-finished send job again, as the queue does after a worker dies. */
const rerunSendJobs = () => db.query("update jobs set status = 'queued', run_at = now() where type = $1", [MAILBOX_JOBS.sendDraft]);

const failing = (method: keyof MailProvider, when: () => boolean) => (provider: MailProvider): MailProvider =>
  new Proxy(provider, {
    get(target, prop) {
      const value = (target as any)[prop];
      if (typeof value !== "function") return value;
      return (...args: any[]) => (prop === method && when() ? Promise.reject(new Error("provider is down")) : value.apply(target, args));
    },
  });

let revision = 0;
beforeEach(() => { revision = 0; });
const save = (body: string, extra: Partial<Parameters<typeof saveComposerDraft>[1]> = {}) =>
  saveComposerDraft(db, { accountId: ACCOUNT, composerId: COMPOSER, revision: ++revision, draft: text(body), ...extra });

/** A saved draft, written by the worker, ready to send. */
async function savedDraft(body = "Final text", composerId = COMPOSER): Promise<string> {
  const request = await save(body, { composerId });
  if (!request.ok) throw new Error(request.error);
  await drain();
  return (await getComposerSave(db, ACCOUNT, request.batchId))!.draftId!;
}
async function sendNow(draftId: string, sendAfter?: Date): Promise<string> {
  const request = await requestComposedSend(db, { accountId: ACCOUNT, draftId, sendAfter, mode: sendAfter ? "later" : "now", summary });
  if (!request.ok) throw new Error(request.error);
  return request.sendId;
}
/** A send that was interrupted after the worker claimed it: its outcome is unknown. */
async function interrupted(draftId: string): Promise<string> {
  const sendId = await sendNow(draftId);
  await db.query("update mailbox_batches set status = 'sending' where id = $1", [sendId]); // the worker died mid-send
  await drain();
  expect((await getOutboxItem(db, ACCOUNT, sendId))!.status).toBe("unknown");
  return sendId;
}

describe("autosave", () => {
  it("creates exactly one draft however fast the edits arrive, then updates it", async () => {
    // Eight saves at the same moment, before the worker has done anything.
    const burst = await Promise.all(Array.from({ length: 8 }, (_, index) => saveComposerDraft(db, { accountId: ACCOUNT, composerId: COMPOSER, revision: index + 1, draft: text(`version ${index + 1}`) })));
    const accepted = burst.filter((result) => result.ok);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({ creating: true });
    for (const refused of burst.filter((result) => !result.ok)) expect(["busy", "stale"]).toContain((refused as Extract<ComposerSaveResult, { ok: false }>).code);
    expect(await db.query("select 1 from mailbox_batches where kind = 'save_draft'")).toHaveLength(1);
    // More typing while the draft is still being created: still nothing new is queued.
    revision = 8;
    expect(await save("version 9")).toMatchObject({ ok: false, code: "busy" });
    await drain();
    expect(await drafts()).toHaveLength(1);

    // From here on every save updates that draft, one at a time.
    const update = await save("version 10");
    expect(update).toMatchObject({ ok: true, creating: false });
    expect(await save("version 11")).toMatchObject({ ok: false, code: "busy" });
    await drain();
    expect(await save("version 12")).toMatchObject({ ok: true, creating: false });
    await drain();
    const [draft, ...others] = await drafts();
    expect(others).toEqual([]);
    expect(draft).toMatchObject({ body: "version 12", to_emails: ["dana@acme.test"] });
    expect(await db.query("select 1 from mailbox_batches where kind = 'save_draft' and draft_input is not null")).toEqual([]);
  });

  it("refuses a save older than one already accepted", async () => {
    await save("one");
    await drain();
    expect(await saveComposerDraft(db, { accountId: ACCOUNT, composerId: COMPOSER, revision: 1, draft: text("late answer") })).toMatchObject({ ok: false, code: "stale" });
    expect((await drafts())[0].body).toBe("one");
  });

  it("does not create a second draft by itself when creating fails; only an explicit retry does", async () => {
    const first = await save("one");
    if (!first.ok) throw new Error(first.error);
    await drain(failing("saveDraft", () => true));
    expect(await getComposerSave(db, ACCOUNT, first.batchId)).toMatchObject({ status: "failed", draftId: null });
    expect(await save("two")).toMatchObject({ ok: false, code: "create_failed", error: expect.stringContaining("provider is down") });
    await drain();
    expect(await drafts()).toEqual([]);

    expect(await save("three", { retryCreate: true })).toMatchObject({ ok: true, creating: true });
    await drain();
    expect(await save("four", { retryCreate: true })).toMatchObject({ ok: true, creating: false });
    await drain();
    expect((await drafts()).map((row) => row.body)).toEqual(["four"]);
  });

  it("refuses a draft that is not well formed without using up the composer's one create", async () => {
    expect(await saveComposerDraft(db, { accountId: ACCOUNT, composerId: COMPOSER, revision: 1, draft: text("x", []) })).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("recipient") });
    expect(await saveComposerDraft(db, { accountId: ACCOUNT, composerId: "bad id!", revision: 1, draft: text("x") })).toMatchObject({ ok: false, code: "invalid" });
    expect(await saveComposerDraft(db, { accountId: ACCOUNT, composerId: COMPOSER, revision: 0, draft: text("x") })).toMatchObject({ ok: false, code: "invalid" });
    expect(await db.query("select 1 from mailbox_batches")).toEqual([]);
    expect(await save("fine")).toMatchObject({ ok: true, creating: true });
  });

  it("updates an existing draft when opened on one, and keeps composers and accounts apart", async () => {
    const draftId = await savedDraft("first");
    const reopened = await saveComposerDraft(db, { accountId: ACCOUNT, composerId: "composer-0002", revision: 1, draftId, draft: text("edited later") });
    expect(reopened).toMatchObject({ ok: true, creating: false });
    await drain();
    expect((await drafts()).map((row) => row.body)).toEqual(["edited later"]);

    // Another composer writing a different email gets its own draft; the same composer id in another account is a different composer.
    await saveComposerDraft(db, { accountId: ACCOUNT, composerId: "composer-0003", revision: 1, draft: text("a second email") });
    await saveComposerDraft(db, { accountId: OTHER, composerId: COMPOSER, revision: 1, draft: text("theirs") });
    await drain();
    expect(await drafts()).toHaveLength(3);
    expect(await createSandboxStore(db, OTHER).listAll()).toHaveLength(1);
    expect(await getComposerSave(db, OTHER, (reopened as { batchId: string }).batchId)).toBeNull();
  });

  it("discards a draft, but not one that is about to be sent", async () => {
    const draftId = await savedDraft();
    const sendId = await sendNow(draftId, new Date(Date.now() + 60_000));
    expect(await discardComposerDraft(db, { accountId: ACCOUNT, draftId })).toMatchObject({ ok: false, error: expect.stringContaining("Cancel the send first") });
    await cancelSendDraft(db, { accountId: ACCOUNT, sendId });
    expect(await discardComposerDraft(db, { accountId: ACCOUNT, draftId })).toMatchObject({ ok: true });
    await drain();
    expect(await drafts()).toEqual([]);
    expect(await db.query("select 1 from compose_sessions where draft_id = $1", [draftId])).toEqual([]);
  });
});

describe("sending", () => {
  it("sends the saved draft exactly once", async () => {
    const draftId = await savedDraft("Final text");
    const sendId = await sendNow(draftId);
    await drain();
    expect(await sentMail()).toEqual([{ id: draftId, to_emails: ["dana@acme.test"], subject: "Offer", body: "Final text" }]);
    expect(await getOutboxItem(db, ACCOUNT, sendId)).toMatchObject({ status: "sent", messageId: draftId, to: ["dana@acme.test"], subject: "Offer", mode: "now", resolution: null });

    // Asking again, running the job again, or saving over it: nothing more goes out.
    expect(await requestComposedSend(db, { accountId: ACCOUNT, draftId, mode: "now", summary })).toMatchObject({ ok: false, code: "refused" });
    expect(await save("changed after sending")).toMatchObject({ ok: false, code: "sending" });
    await rerunSendJobs();
    await drain();
    expect(await sentMail()).toHaveLength(1);
    expect((await listOutbox(db, ACCOUNT)).map((item) => item.status)).toEqual(["sent"]);
    expect(await listOutbox(db, OTHER)).toEqual([]);
    expect(await getOutboxItem(db, OTHER, sendId)).toBeNull();
  });

  it("will not queue a send while a save of the draft is still running, nor a save while the send is queued", async () => {
    const draftId = await savedDraft("old text");
    await save("new text"); // queued, the worker has not written it yet
    expect(await requestComposedSend(db, { accountId: ACCOUNT, draftId, mode: "now", summary })).toMatchObject({ ok: false, code: "saving" });
    await drain();
    await sendNow(draftId, new Date(Date.now() + 10_000));
    expect(await save("newer text")).toMatchObject({ ok: false, code: "sending" });
    await due();
    await drain();
    expect((await sentMail()).map((row) => row.body)).toEqual(["new text"]);
  });

  it("undo within the window sends nothing and keeps the draft, which can then be changed and sent", async () => {
    const draftId = await savedDraft("Before undo");
    const sendId = await sendNow(draftId, new Date(Date.now() + 10_000));
    await drain(); // the window has not passed
    expect(await sentMail()).toEqual([]);
    expect(await cancelSendDraft(db, { accountId: OTHER, sendId })).toBe(false);
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(true);
    await due(); // the time comes anyway
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await drafts()).toEqual([{ id: draftId, to_emails: ["dana@acme.test"], subject: "Offer", body: "Before undo" }]);
    expect((await getOutboxItem(db, ACCOUNT, sendId))!.status).toBe("cancelled");

    expect(await save("After undo")).toMatchObject({ ok: true, creating: false });
    await drain();
    await sendNow(draftId);
    await drain();
    expect((await sentMail()).map((row) => row.body)).toEqual(["After undo"]);
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(false);
  });

  it("a scheduled send waits for its time, can be moved, and then goes once", async () => {
    const draftId = await savedDraft();
    const at = new Date(Date.now() + 60 * 60_000);
    const sendId = await sendNow(draftId, at);
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await getOutboxItem(db, ACCOUNT, sendId)).toMatchObject({ status: "queued", mode: "later", sendAfter: at });

    const later = new Date(Date.now() + 2 * 60 * 60_000);
    expect(await rescheduleSend(db, { accountId: OTHER, sendId, sendAfter: later })).toMatchObject({ ok: false });
    expect(await rescheduleSend(db, { accountId: ACCOUNT, sendId, sendAfter: new Date(Date.now() - 1000) })).toMatchObject({ ok: false, code: "invalid" });
    expect(await rescheduleSend(db, { accountId: ACCOUNT, sendId, sendAfter: new Date(Date.now() + 25 * 60 * 60_000) })).toMatchObject({ ok: false, code: "invalid" });
    const moved = await rescheduleSend(db, { accountId: ACCOUNT, sendId, sendAfter: later });
    if (!moved.ok) throw new Error(moved.error);
    expect((await listOutbox(db, ACCOUNT)).map((item) => [item.status, item.sendAfter?.getTime()])).toEqual(expect.arrayContaining([["cancelled", at.getTime()], ["queued", later.getTime()]]));
    expect(await getOutboxItem(db, ACCOUNT, moved.sendId)).toMatchObject({ to: ["dana@acme.test"], subject: "Offer", mode: "later" });
    // Moving the one that was replaced is refused, and leaves everything as it is.
    expect(await rescheduleSend(db, { accountId: ACCOUNT, sendId, sendAfter: later })).toMatchObject({ ok: false, code: "refused" });

    await due(); // both the old and the new job become due
    await drain();
    expect(await sentMail()).toHaveLength(1);
    expect((await getOutboxItem(db, ACCOUNT, moved.sendId))!.status).toBe("sent");
  });

  it("a scheduled send that is cancelled before its time never goes", async () => {
    const draftId = await savedDraft();
    const sendId = await sendNow(draftId, new Date(Date.now() + 60 * 60_000));
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(true);
    await due();
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await drafts()).toHaveLength(1);
  });
});

describe("an interrupted send", () => {
  it("is never retried by itself, and blocks sending the draft again until someone answers", async () => {
    const draftId = await savedDraft();
    const sendId = await interrupted(draftId);
    await rerunSendJobs();
    await drain();
    await rerunSendJobs();
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await countSendsToCheck(db, ACCOUNT)).toBe(1);
    expect(await countSendsToCheck(db, OTHER)).toBe(0);
    expect(await requestComposedSend(db, { accountId: ACCOUNT, draftId, mode: "now", summary })).toMatchObject({ ok: false, code: "unsettled" });
    expect(await getOutboxItem(db, ACCOUNT, sendId)).toMatchObject({ status: "unknown", resolution: null, resentAs: null, error: expect.stringContaining("Sent folder") });
  });

  it("resolved as sent: nothing more is sent, ever, and the answer stands", async () => {
    const draftId = await savedDraft();
    const sendId = await interrupted(draftId);
    expect(await resolveUnknownSend(db, { accountId: OTHER, sendId, outcome: "sent" })).toMatchObject({ ok: false });
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "sent" })).toEqual({ ok: true, resolution: "sent", resentAs: null });
    expect(await countSendsToCheck(db, ACCOUNT)).toBe(0);
    // The answer cannot be turned into a resend afterwards, and the composer will not send it either.
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_resend" })).toMatchObject({ ok: false, error: expect.stringContaining("already answered") });
    expect(await requestComposedSend(db, { accountId: ACCOUNT, draftId, mode: "now", summary })).toMatchObject({ ok: false, code: "unsettled" });
    await due();
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await db.query("select 1 from mailbox_batches where kind = 'send_draft'")).toHaveLength(1);
  });

  it("resolved as not sent, send it: queues one new send, exactly once, even when asked twice at the same moment", async () => {
    const draftId = await savedDraft("Send me once");
    const sendId = await interrupted(draftId);
    const answers = await Promise.all([1, 2, 3].map(() => resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_resend" })));
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
    expect(await db.query("select 1 from mailbox_batches where kind = 'send_draft' and status = 'queued'")).toHaveLength(1);
    await drain();
    expect((await sentMail()).map((row) => row.body)).toEqual(["Send me once"]);

    const old = (await getOutboxItem(db, ACCOUNT, sendId))!;
    expect(old).toMatchObject({ status: "unknown", resolution: "not_sent_resend" });
    expect(await getOutboxItem(db, ACCOUNT, old.resentAs!)).toMatchObject({ status: "sent", mode: "resend", resendOf: sendId, to: ["dana@acme.test"] });
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_resend" })).toMatchObject({ ok: false });
    await rerunSendJobs();
    await drain();
    expect(await sentMail()).toHaveLength(1);
  });

  it("resolved as not sent, keep the draft: nothing is sent until the person sends it themselves", async () => {
    const draftId = await savedDraft();
    const sendId = await interrupted(draftId);
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_keep" })).toEqual({ ok: true, resolution: "not_sent_keep", resentAs: null });
    await due();
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await drafts()).toHaveLength(1);
    await sendNow(draftId);
    await drain();
    expect(await sentMail()).toHaveLength(1);
  });

  it("when the email did go out and the person wrongly says it did not, the resend finds no draft and sends nothing", async () => {
    const draftId = await savedDraft();
    const sendId = await sendNow(draftId);
    await drain(); // really sent
    await db.query("update mailbox_batches set status = 'sending', result = null where id = $1", [sendId]); // but the worker died before recording it
    await rerunSendJobs();
    await drain();
    expect((await getOutboxItem(db, ACCOUNT, sendId))!.status).toBe("unknown");

    const answer = await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_resend" });
    if (!answer.ok) throw new Error(answer.error);
    await drain();
    expect(await sentMail()).toHaveLength(1);
    expect(await getOutboxItem(db, ACCOUNT, answer.resentAs!)).toMatchObject({ status: "failed", error: expect.stringMatching(/not found/i) });
  });

  it("only a send whose outcome is unknown can be answered for", async () => {
    const draftId = await savedDraft();
    const sendId = await sendNow(draftId, new Date(Date.now() + 60_000));
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "not_sent_resend" })).toMatchObject({ ok: false, error: expect.stringContaining("not waiting for an answer") });
    expect(await resolveUnknownSend(db, { accountId: ACCOUNT, sendId, outcome: "maybe" as any })).toMatchObject({ ok: false });
    expect(await db.query("select 1 from mailbox_batches where kind = 'send_draft'")).toHaveLength(1);
  });
});

describe("undo time setting", () => {
  it("defaults to 10 seconds, keeps a choice per account, and stays within 0 to 30", async () => {
    expect(await getComposeSettings(db, ACCOUNT)).toEqual({ undoSeconds: 10 });
    expect(await saveComposeSettings(db, ACCOUNT, { undoSeconds: 0 })).toEqual({ undoSeconds: 0 });
    expect(await saveComposeSettings(db, OTHER, { undoSeconds: 99 })).toEqual({ undoSeconds: 30 });
    expect(await getComposeSettings(db, ACCOUNT)).toEqual({ undoSeconds: 0 });
    expect(await getComposeSettings(db, OTHER)).toEqual({ undoSeconds: 30 });
  });
});

describe("send and archive", () => {
  const inbox = async () => (await db.query("select archived from sandbox_messages where kind = 'inbound'")).map((row) => row.archived);
  async function reply(archiveThread: string | null) {
    await createSandboxStore(db, ACCOUNT).insert({ id: "in1", threadId: "t1", kind: "inbound", fromName: null, fromEmail: "dana@acme.test", toEmail: "me@x.test", subject: "Offer", body: "Hi", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date() });
    const draftId = await savedDraft();
    const request = await requestComposedSend(db, { accountId: ACCOUNT, draftId, mode: "now", summary, archiveThread, sendAfter: new Date(Date.now() + 60_000) });
    if (!request.ok) throw new Error(request.error);
    return request.sendId;
  }
  it("archives only once the email has gone, also after it was moved to another time", async () => {
    const sendId = await reply("t1");
    await drain();
    expect(await inbox()).toEqual([false]);
    expect((await rescheduleSend(db, { accountId: ACCOUNT, sendId, sendAfter: new Date(Date.now() + 120_000) })).ok).toBe(true);
    await due();
    await drain();
    expect(await sentMail()).toHaveLength(1);
    expect(await inbox()).toEqual([true]);
  });
  it("leaves the conversation alone when the send is cancelled, or was an ordinary one", async () => {
    const sendId = await reply("t1");
    expect(await cancelSendDraft(db, { accountId: ACCOUNT, sendId })).toBe(true);
    await due();
    await drain();
    expect(await sentMail()).toEqual([]);
    expect(await inbox()).toEqual([false]);
  });
  it("does not archive when the mailbox refuses the email", async () => {
    await reply("t1");
    await due();
    await drain(failing("sendDraft", () => true));
    expect(await inbox()).toEqual([false]);
  });
});
