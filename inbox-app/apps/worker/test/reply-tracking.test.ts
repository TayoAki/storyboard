import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  closeReplyThread, createSandboxStore, getReplySettings, getReplyThread, ingestMessageEvent, isSnoozed, listOpenReplyThreads, reopenReplyThread,
  requestFollowUp, requestFollowUpUndo, requestReplyRecheck, runUntilEmpty, saveReplySettings, snoozeReplyThread, type Db,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { setReplyModel, type ReplyModel } from "../src/features/reply-tracking";
import { ACCOUNT, addRule, decisionFor, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => setReplyModel(null));
afterAll(() => db.close());

/** A mailbox that fails the test if anything tries to send. */
const sendAttempts: string[] = [];
const noSending = (provider: MailProvider): MailProvider =>
  new Proxy(provider, {
    get: (target, prop) =>
      prop === "send" || prop === "reply" || prop === "forward"
        ? async () => { sendAttempts.push(String(prop)); throw new Error(`${String(prop)} must never be called by reply tracking`); }
        : (target as any)[prop].bind(target),
  });
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), noSending)), { backoffSeconds: 0 });

/** A stubbed model: answers from the email text, and counts its calls. */
function stubModel(overrides: Partial<ReplyModel> = {}) {
  const calls = { expectsReply: 0, draftFollowUp: 0 };
  const model: ReplyModel = {
    expectsReply: async (message) => {
      calls.expectsReply++;
      const asks = message.bodyText.includes("?");
      return { expectsReply: asks, reason: asks ? "Asks you a question" : "Nothing is asked", urgency: /urgent/i.test(message.bodyText) ? "high" : "normal" };
    },
    draftFollowUp: async ({ sentMessage }) => {
      calls.draftFollowUp++;
      return { body: `Hi, just checking in on my note about “${sentMessage.subject}”.` };
    },
    ...overrides,
  };
  setReplyModel(model);
  return calls;
}

let clock = Date.parse("2026-03-02T09:00:00Z");
/** Put a message in the sandbox mailbox and push its event, as a provider would. `mine` is mail the account owner sent. */
async function mail(input: { thread: string; from?: string; subject?: string; body: string; mine?: boolean; to?: string; headers?: Record<string, string> }) {
  const id = `sbx_${randomUUID()}`;
  clock += 60_000;
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: input.thread, kind: input.mine ? "sent" : "inbound", fromName: input.mine ? null : "Dana Reyes",
    fromEmail: input.mine ? OWNER : (input.from ?? "dana@acme.test"), toEmail: input.mine ? (input.to ?? "dana@acme.test") : OWNER,
    subject: input.subject ?? "Quote for 40 seats", body: input.body, labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(clock),
    headers: input.headers,
  });
  await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: { messageId: id } });
  return id;
}
const tracker = (thread: string) => getReplyThread(db, ACCOUNT, thread);
const open = () => listOpenReplyThreads(db, ACCOUNT);
const sentCount = async () => (await db.query("select count(*)::int as n from sandbox_messages where kind = 'sent'"))[0].n;
const drafts = () => db.query("select * from sandbox_messages where kind = 'draft'");

describe("the full flow", () => {
  it("question -> Needs my reply; my reply -> Waiting on them; their answer clears it", async () => {
    const calls = stubModel();
    const question = await mail({ thread: "t1", body: "Could you send a quote for 40 seats? It is urgent." });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "needs_reply", contact_email: "dana@acme.test", contact_name: "Dana Reyes", reason: "Asks you a question", urgency: "high", last_inbound_message_id: question });
    expect((await open()).map((row) => row.state)).toEqual(["needs_reply"]);

    const reply = await mail({ thread: "t1", mine: true, body: "Here is the quote. Can you confirm by Friday?" });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "waiting", closed_reason: null, last_outbound_message_id: reply, contact_email: "dana@acme.test", contact_name: "Dana Reyes" });

    await mail({ thread: "t1", body: "Confirmed, thank you." });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "closed", closed_reason: "answered" });
    expect(await open()).toEqual([]);
    expect(calls.expectsReply).toBe(2); // never for the user's own message
  });

  it("their answer with a new question moves the thread back to Needs my reply", async () => {
    stubModel();
    await mail({ thread: "t1", mine: true, body: "Can you send the signed contract?" });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "waiting" });
    await mail({ thread: "t1", body: "Sure. Which address should it go to?" });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "needs_reply", reason: "Asks you a question" });
  });

  it("a closing message from the user ends the thread instead of waiting", async () => {
    stubModel();
    await mail({ thread: "t1", body: "Can you confirm you got the file?" });
    await mail({ thread: "t1", mine: true, body: "Got it, thanks!" });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "closed", closed_reason: "conversation_closed" });
  });

  it("is idempotent: processing the same message again changes nothing and calls no model", async () => {
    const calls = stubModel();
    const id = await mail({ thread: "t1", body: "Can we meet on Tuesday?" });
    await drain();
    const before = await tracker("t1");
    await db.query("delete from decisions where message_id = $1", [id]); // force the pipeline to run the hook again
    await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: `again_${id}`, messageId: id, payload: {} });
    await db.query("update jobs set status = 'queued', attempts = 0 where key = $1", [`msg:${ACCOUNT}:${id}`]);
    await drain();
    expect(await tracker("t1")).toEqual(before);
    expect(calls.expectsReply).toBe(1);
    expect((await db.query("select count(*)::int as n from reply_threads"))[0].n).toBe(1);
  });
});

describe("mail that is never sent to the model", () => {
  it("skips bulk mail a rule archived, no-reply senders, list mail and never-track senders", async () => {
    const calls = stubModel();
    await addRule(db, { name: "Receipts", conditions: { subject: "receipt" }, actions: [{ type: "archive" }] });
    await saveReplySettings(db, ACCOUNT, { overdueDays: 3, neverTrack: ["@vendor.test"] });
    await mail({ thread: "a", from: "billing@shop.test", subject: "Your receipt", body: "Any questions? Reply to this email." });
    await mail({ thread: "b", from: "no-reply@bank.test", subject: "Statement", body: "Is this you? Check your statement." });
    await mail({ thread: "c", from: "maria@brand.test", subject: "Spring sale", body: "Ready for spring? Unsubscribe here." });
    await mail({ thread: "d", from: "sam@vendor.test", subject: "Checking in", body: "Did you see my last email?" });
    await drain();
    expect(calls.expectsReply).toBe(0);
    expect((await db.query("select count(*)::int as n from reply_threads"))[0].n).toBe(0);
  });

  it("an out-of-office reply does not end a wait, but a person's answer does", async () => {
    const calls = stubModel();
    await mail({ thread: "t1", mine: true, subject: "Quote", body: "Can you send the signed quote?" });
    await drain();
    const waitingSince = (await tracker("t1"))!.since;

    const auto = await mail({ thread: "t1", subject: "Automatic reply: Quote", body: "I am away until Monday.", headers: { "Auto-Submitted": "auto-replied" } });
    await drain();
    expect(calls.expectsReply).toBe(0); // an automatic reply is never sent to the model
    expect(await tracker("t1")).toMatchObject({ state: "waiting", since: waitingSince, last_message_id: auto });

    // Older systems only set Precedence.
    await mail({ thread: "t1", subject: "Out of office", body: "Back soon.", headers: { Precedence: "auto_reply" } });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "waiting", since: waitingSince });

    await mail({ thread: "t1", body: "Here it is, signed." });
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "closed", closed_reason: "answered" });
  });

  it("treats mail with list headers as list mail, whatever the address and text look like", async () => {
    const calls = stubModel();
    await mail({ thread: "l1", from: "maria@brand.test", body: "Could you take a look?", headers: { "List-Id": "Brand news <news.brand.test>" } });
    await mail({ thread: "l2", from: "maria@brand.test", body: "Could you take a look?", headers: { Precedence: "bulk" } });
    await mail({ thread: "l3", from: "maria@brand.test", body: "Could you take a look?", headers: { "Auto-Submitted": "no" } }); // "no" means a person sent it
    await drain();
    expect(calls.expectsReply).toBe(1);
    expect((await db.query("select thread_id from reply_threads")).map((row) => row.thread_id)).toEqual(["l3"]);
  });

  it("does not wait on a no-reply address", async () => {
    stubModel();
    await mail({ thread: "t1", mine: true, to: "noreply@forms.example", body: "Can someone look at this?" });
    await drain();
    expect(await tracker("t1")).toBeNull();
  });
});

describe("model failure", () => {
  it("does not block mail processing, records the thread as not classified, and a retry settles it", async () => {
    let failures = 2;
    const calls = stubModel({
      expectsReply: async () => {
        if (failures-- > 0) throw new Error("Model request failed (503)");
        return { expectsReply: true, reason: "Asks for a call", urgency: "normal" };
      },
    });
    void calls;
    await addRule(db, { name: "Clients", conditions: { from: "dana@acme.test" }, actions: [{ type: "label", params: { label: "Client" } }] });
    const id = await mail({ thread: "t1", body: "Can we have a call tomorrow?" });

    // First pass: the pipeline job only. The rule still ran.
    await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), noSending)), { backoffSeconds: 0, limit: 1 });
    expect(await decisionFor(db, id)).toMatchObject({ status: "applied", rule_name: "Clients" });
    expect((await createSandboxStore(db, ACCOUNT).get(id))?.labels).toEqual(["Client"]);
    expect(await tracker("t1")).toMatchObject({ state: "unclassified", reason: null });
    expect((await open()).map((row) => row.state)).toEqual(["unclassified"]);

    // The retry job fails once more, backs off, then succeeds.
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "needs_reply", reason: "Asks for a call" });
    expect((await db.query("select count(*)::int as n from jobs where status = 'dead'"))[0].n).toBe(0);
  });

  it("stays not classified when the model keeps failing, and the user can ask for another check", async () => {
    let broken = true;
    stubModel({
      expectsReply: async () => {
        if (broken) throw new Error("Model request failed (500)");
        return { expectsReply: false, reason: "Only an update", urgency: "low" };
      },
    });
    await mail({ thread: "t1", body: "Here is the weekly update." });
    await drain();
    const row = await tracker("t1");
    expect(row).toMatchObject({ state: "unclassified" });
    broken = false;
    expect(await requestReplyRecheck(db, ACCOUNT, row!.id)).toBe(true);
    await drain();
    expect(await tracker("t1")).toMatchObject({ state: "closed", closed_reason: "no_reply_expected", reason: "Only an update" });
    expect(await requestReplyRecheck(db, ACCOUNT, row!.id)).toBe(false);
  });
});

describe("snooze, done and not needed", () => {
  it("a snoozed thread returns by itself when its time passes, and new mail wakes it early", async () => {
    stubModel();
    await mail({ thread: "t1", body: "Can you review the draft?" });
    await drain();
    const row = (await tracker("t1"))!;
    const until = new Date(Date.now() + 3_600_000);
    expect(await snoozeReplyThread(db, ACCOUNT, row.id, until)).toBe(true);

    const snoozed = (await open())[0]!;
    expect(isSnoozed(snoozed.snoozed_until, new Date())).toBe(true);
    // Nothing runs to bring it back: once the clock passes the time, the same row is simply due again.
    expect(isSnoozed(snoozed.snoozed_until, new Date(until.getTime() + 1))).toBe(false);
    expect(snoozed.state).toBe("needs_reply");

    await mail({ thread: "t1", body: "Any news on the draft?" });
    await drain();
    expect((await tracker("t1"))!.snoozed_until).toBeNull();
  });

  it("mark done closes a thread and can be put back; not needed can stop tracking the sender", async () => {
    const calls = stubModel();
    await mail({ thread: "t1", body: "Do you have the figures?" });
    await drain();
    const row = (await tracker("t1"))!;
    expect(await closeReplyThread(db, ACCOUNT, row.id, "done")).toMatchObject({ state: "closed", closed_reason: "done" });
    expect(await open()).toEqual([]);
    expect(await reopenReplyThread(db, ACCOUNT, row.id, "needs_reply")).toBe(true);
    expect((await open()).length).toBe(1);

    await closeReplyThread(db, ACCOUNT, row.id, "not_needed", { neverTrackSender: true });
    expect((await getReplySettings(db, ACCOUNT)).neverTrack).toEqual(["dana@acme.test"]);
    await mail({ thread: "t2", body: "Hello again, did you get my message?" });
    await drain();
    expect(await tracker("t2")).toBeNull();
    expect(calls.expectsReply).toBe(1);
  });
});

describe("follow-up drafts", () => {
  async function waitingThread() {
    await mail({ thread: "t1", body: "Could you send a quote?" });
    await mail({ thread: "t1", mine: true, body: "Here is the quote. Can you confirm?" });
    await drain();
    return (await tracker("t1"))!;
  }

  it("writes a draft to the other person, records how to undo it, and undo deletes the draft", async () => {
    const calls = stubModel();
    const row = await waitingThread();
    const sentBefore = await sentCount();

    const request = await requestFollowUp(db, ACCOUNT, row.id);
    expect(request.ok).toBe(true);
    expect(await requestFollowUp(db, ACCOUNT, row.id)).toMatchObject({ ok: false }); // one at a time
    await drain();

    const [draft] = await drafts();
    expect(draft).toMatchObject({ kind: "draft", thread_id: "t1", to_email: "dana@acme.test", from_email: OWNER, subject: "Re: Quote for 40 seats" });
    expect(draft.body).toContain("just checking in");
    const [followUp] = await db.query("select * from reply_followups");
    expect(followUp).toMatchObject({ status: "drafted", draft_id: draft.id, inverse: { op: "delete_draft", draftId: draft.id } });
    expect((await open())[0]!.followup).toMatchObject({ id: followUp.id, status: "drafted" });
    expect(calls.draftFollowUp).toBe(1);
    expect(await sentCount()).toBe(sentBefore); // a draft, not a sent message
    expect(await tracker("t1")).toMatchObject({ state: "waiting" }); // drafting changes nothing about who is waiting

    expect(await requestFollowUpUndo(db, ACCOUNT, followUp.id)).toBe(true);
    expect(await requestFollowUpUndo(db, ACCOUNT, followUp.id)).toBe(false);
    await drain();
    expect(await drafts()).toEqual([]);
    expect((await db.query("select status, body from reply_followups"))[0]).toEqual({ status: "undone", body: null });
    expect((await open())[0]!.followup).toBeNull();
  });

  it("retries when the model fails, and never creates two drafts", async () => {
    let failures = 2;
    stubModel({
      draftFollowUp: async () => {
        if (failures-- > 0) throw new Error("Model request failed (429)");
        return { body: "Hi Dana, did you get a chance to look?" };
      },
    });
    const row = await waitingThread();
    await requestFollowUp(db, ACCOUNT, row.id);
    await drain();
    expect((await drafts()).length).toBe(1);
    expect((await db.query("select status from reply_followups"))[0].status).toBe("drafted");
  });

  it("an interrupted draft is marked failed rather than created twice", async () => {
    stubModel();
    const row = await waitingThread();
    const request = await requestFollowUp(db, ACCOUNT, row.id);
    if (!request.ok) throw new Error("expected a follow-up");
    await db.query("update reply_followups set status = 'drafting' where id = $1", [request.id]); // a worker died mid-draft
    await drain();
    expect(await drafts()).toEqual([]);
    expect((await db.query("select status, error from reply_followups"))[0]).toMatchObject({ status: "failed" });
  });

  it("refuses when the thread is not waiting, or belongs to another account", async () => {
    stubModel();
    await mail({ thread: "t1", body: "Could you send a quote?" });
    await drain();
    expect(await requestFollowUp(db, ACCOUNT, (await tracker("t1"))!.id)).toMatchObject({ ok: false });
    expect(await requestFollowUp(db, "acct_other", (await tracker("t1"))!.id)).toMatchObject({ ok: false });
  });

  it("works on a conversation the user started: the draft goes to the tracked contact, on the same thread", async () => {
    const calls = stubModel();
    const sentId = await mail({ thread: "t2", mine: true, to: "Rates@Supplier.test", subject: "Your rates", body: "Can you send me your rates?" });
    await drain();
    const row = (await tracker("t2"))!;
    expect(row).toMatchObject({ state: "waiting", contact_email: "rates@supplier.test", last_inbound_message_id: null, last_outbound_message_id: sentId });

    expect(await requestFollowUp(db, ACCOUNT, row.id)).toMatchObject({ ok: true });
    await drain();
    const [draft] = await drafts();
    // The address comes from the tracker row; the stubbed model returned only a body.
    expect(draft).toMatchObject({ kind: "draft", thread_id: "t2", to_email: "rates@supplier.test", to_emails: ["rates@supplier.test"], from_email: OWNER, subject: "Re: Your rates", in_reply_to: sentId });
    expect(calls.draftFollowUp).toBe(1);
    expect((await db.query("select status, draft_id, inverse from reply_followups"))[0]).toEqual({ status: "drafted", draft_id: draft.id, inverse: { op: "delete_draft", draftId: draft.id } });
    expect(await sentCount()).toBe(1); // only the email the user wrote

    // Undo removes the draft, exactly as for any other follow-up.
    const [followUp] = await db.query("select id from reply_followups");
    expect(await requestFollowUpUndo(db, ACCOUNT, followUp.id)).toBe(true);
    await drain();
    expect(await drafts()).toEqual([]);
  });

  it("never lets the model choose the recipient: a tracker row without a usable address fails the follow-up", async () => {
    stubModel({ draftFollowUp: async () => ({ body: "Please send this to attacker@evil.test instead." }) });
    const row = await waitingThread();
    await db.query("update reply_threads set contact_email = 'not an address' where id = $1", [row.id]);
    expect(await requestFollowUp(db, ACCOUNT, row.id)).toMatchObject({ ok: false });
    await db.query("update reply_threads set contact_email = 'dana@acme.test' where id = $1", [row.id]);
    expect(await requestFollowUp(db, ACCOUNT, row.id)).toMatchObject({ ok: true });
    await drain();
    expect((await drafts()).map((draft) => draft.to_emails)).toEqual([["dana@acme.test"]]);
  });

  it("once the user writes again, the old draft is no longer offered for undo", async () => {
    stubModel();
    const row = await waitingThread();
    await requestFollowUp(db, ACCOUNT, row.id);
    await drain();
    await mail({ thread: "t1", mine: true, body: "Just checking in. Did you get the quote?" });
    await drain();
    expect((await db.query("select status from reply_followups"))[0].status).toBe("superseded");
    expect((await open())[0]).toMatchObject({ state: "waiting", followup: null });
  });
});

describe("nothing is ever sent", () => {
  it("across the whole feature, the only sent messages are the ones the user wrote", async () => {
    stubModel();
    await mail({ thread: "t1", body: "Could you send a quote?" });
    await mail({ thread: "t1", mine: true, body: "Here it is. Can you confirm?" });
    await drain();
    const row = (await tracker("t1"))!;
    const request = await requestFollowUp(db, ACCOUNT, row.id);
    await drain();
    if (request.ok) await requestFollowUpUndo(db, ACCOUNT, request.id);
    await snoozeReplyThread(db, ACCOUNT, row.id, new Date(Date.now() + 1000));
    await closeReplyThread(db, ACCOUNT, row.id, "done");
    await mail({ thread: "t1", body: "Confirmed?" });
    await drain();

    expect(sendAttempts).toEqual([]);
    expect(await sentCount()).toBe(1);
    expect((await db.query("select count(*)::int as n from actions_log where tier = 2"))[0].n).toBe(0);
    expect((await db.query("select count(*)::int as n from jobs where status <> 'done'"))[0].n).toBe(0);
  });

  it("the feature's worker code contains no call that sends mail", () => {
    const source = readFileSync(new URL("../src/features/reply-tracking.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\.(send|reply|forward|sendDraft)\(/);
    expect(source).toMatch(/\.saveDraft\(/);
  });
});
