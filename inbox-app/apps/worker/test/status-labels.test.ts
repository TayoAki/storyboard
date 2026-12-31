import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applyReplyMessage, clearStatusLabels, closeReplyThread, createSandboxStore, dueAt, findReplyThread, getReplyThread, labelsOnThread, listReplyEvents, queueReminders, reopenReplyThread, runUntilEmpty,
  saveReminderSettings, saveStatusLabels, snoozeReplyThread, statusLabelSummary, type Db, type ReplyEvent,
} from "@app/db";
import type { MailProvider } from "@app/mail";
import { setReplyModel } from "../src/features/reply-tracking";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, mailbox, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => setReplyModel(null));
afterAll(() => db.close());

const NAMES = { needsReply: "Needs reply", waiting: "Waiting", done: "Done" };
const drain = (wrap?: (provider: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
let clock = Date.parse("2026-12-01T09:00:00Z");

/** A message on a conversation, in the mailbox and in reply tracking. */
async function mail(thread: string, who: "me" | "them", labels: string[] = []): Promise<string> {
  const id = `m_${randomUUID()}`;
  const at = new Date((clock += 60_000));
  const mine = who === "me";
  await createSandboxStore(db, ACCOUNT).insert({
    id, threadId: thread, kind: mine ? "sent" : "inbound", fromName: null, fromEmail: mine ? OWNER : "dana@acme.test", toEmail: mine ? "dana@acme.test" : OWNER, subject: "Quote", body: "x",
    labels, archived: false, isRead: false, starred: false, authPass: true, createdAt: at,
  });
  const event: ReplyEvent = mine ? { kind: "outbound", at, closes: false } : { kind: "inbound_judged", at, verdict: { expectsReply: true, reason: "Asks for a quote", urgency: "normal" } };
  await applyReplyMessage(db, { accountId: ACCOUNT, threadId: thread, messageId: id, messageAt: at, direction: mine ? "outbound" : "inbound", contact: { email: "dana@acme.test" }, subject: "Quote", event });
  return id;
}
const labels = async (thread: string) => (await db.query("select labels from sandbox_messages where thread_id = $1", [thread])).flatMap((row) => row.labels as string[]).sort();
const row = async (thread: string) => (await getReplyThread(db, ACCOUNT, thread))!;
const setLabels = (id: string, next: string[]) => createSandboxStore(db, ACCOUNT).update(id, { labels: next });

describe("status labels", () => {
  it("follow the conversation, exactly one at a time, and leave other labels alone", async () => {
    await mail("t1", "them", ["Clients"]);
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain();
    expect(await labels("t1")).toEqual(["Clients", "Needs reply"]);
    await mail("t1", "me");
    await drain();
    expect(await labels("t1")).toEqual(["Clients", "Waiting"]);
    await mail("t1", "them");
    await drain();
    expect(await labels("t1")).toEqual(["Clients", "Needs reply"]);
    await closeReplyThread(db, ACCOUNT, (await row("t1")).id, "done");
    await drain();
    expect(await labels("t1")).toEqual(["Clients", "Done"]);
    await reopenReplyThread(db, ACCOUNT, (await row("t1")).id, "needs_reply");
    await drain();
    expect(await labels("t1")).toEqual(["Clients", "Needs reply"]);
    expect((await db.query("select inverse from status_labels"))[0].inverse).toMatchObject({ op: "remove_label", label: "Needs reply" });
  });

  it("do nothing while the feature is off", async () => {
    await mail("t1", "them");
    await drain();
    expect(await labels("t1")).toEqual([]);
    expect(await db.query("select 1 from jobs where type like 'status-label%'")).toHaveLength(0);
  });

  it("never touch a label the user put there, even with the same name", async () => {
    // The user's own "Waiting" and "Needs reply" were there first.
    const first = await mail("t1", "them", ["Waiting", "Needs reply"]);
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain();
    expect(await labelsOnThread(db, (await row("t1")).id)).toEqual([]); // nothing of ours was added
    await mail("t1", "me");
    await drain();
    await closeReplyThread(db, ACCOUNT, (await row("t1")).id, "done");
    await drain();
    expect(await labels("t1")).toEqual(["Done", "Needs reply", "Waiting"]);
    await clearStatusLabels(db, ACCOUNT);
    await drain();
    expect((await mailbox(db, first))!.labels).toEqual(["Waiting", "Needs reply"]);
    expect(await labels("t1")).toEqual(["Needs reply", "Waiting"]);
  });

  it("a user's label on another message of the conversation survives when ours goes", async () => {
    const first = await mail("t1", "them");
    await mail("t1", "them");
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain();
    await setLabels(first, ["Needs reply"]); // now by hand, on the older message
    await mail("t1", "me");
    await drain();
    expect((await mailbox(db, first))!.labels).toEqual(["Needs reply"]);
  });

  it("a label the user takes off stays off until the status changes", async () => {
    const id = await mail("t1", "them");
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain();
    await setLabels(id, []);
    await mail("t1", "them");
    await drain();
    expect(await labels("t1")).toEqual([]);
    await mail("t1", "me");
    await drain();
    expect(await labels("t1")).toEqual(["Waiting"]);
  });

  it("renaming moves every label the app added, and one click takes them all back", async () => {
    await mail("t1", "them");
    await mail("t2", "me", ["Mine"]);
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain();
    expect(await saveStatusLabels(db, ACCOUNT, { needsReply: "To answer", waiting: "On hold", done: "Finished" })).toEqual({ ok: true });
    await drain();
    expect([await labels("t1"), await labels("t2")]).toEqual([["To answer"], ["Mine", "On hold"]]);
    expect((await saveStatusLabels(db, ACCOUNT, { ...NAMES, done: "waiting" })).ok).toBe(false);

    expect(await clearStatusLabels(db, ACCOUNT)).toEqual({ removing: 2 });
    await mail("t1", "me"); // a change right after turning it off adds nothing
    await drain();
    expect([await labels("t1"), await labels("t2")]).toEqual([[], ["Mine"]]);
    expect(await statusLabelSummary(db, ACCOUNT)).toMatchObject({ total: 0, failing: 0, working: false });
  });

  it("an attempt that died after adding still knows the label is the app's; a failed removal can be tried again", async () => {
    await mail("t1", "them");
    await saveStatusLabels(db, ACCOUNT, NAMES);
    let die = true;
    const dying = (provider: MailProvider): MailProvider => new Proxy(provider, {
      get: (target, prop) => prop === "addLabel" && die
        ? async (...args: [string, string]) => { await target.addLabel(...args); die = false; throw new Error("connection lost"); }
        : (target as any)[prop].bind(target),
    });
    await drain(dying);
    expect(await labels("t1")).toEqual(["Needs reply"]);
    expect(await labelsOnThread(db, (await row("t1")).id)).toMatchObject([{ state: "on" }]);

    await clearStatusLabels(db, ACCOUNT);
    await drain((provider) => new Proxy(provider, { get: (target, prop) => (prop === "removeLabel" ? async () => { throw new Error("mailbox is down"); } : (target as any)[prop].bind(target)) }));
    expect(await statusLabelSummary(db, ACCOUNT)).toMatchObject({ total: 1, failing: 1, lastError: "mailbox is down", working: false });
    await clearStatusLabels(db, ACCOUNT);
    await drain();
    expect(await labels("t1")).toEqual([]);
  });

  it("when the mailbox does not report labels, nothing is added", async () => {
    await mail("t1", "them");
    await saveStatusLabels(db, ACCOUNT, NAMES);
    await drain((provider) => new Proxy(provider, {
      get: (target, prop) => prop === "getThread"
        ? async (id: string) => { const thread = await target.getThread(id); return { ...thread, messages: thread.messages.map((message) => ({ ...message, labels: undefined })) }; }
        : (target as any)[prop].bind(target),
    }));
    expect(await labels("t1")).toEqual([]);
  });
});

describe("history", () => {
  it("records every change and why, by either id, for its own mailbox only", async () => {
    await mail("t1", "them");
    await mail("t1", "me");
    const thread = await row("t1");
    const at = new Date((clock += 60_000));
    await applyReplyMessage(db, { accountId: ACCOUNT, threadId: "t1", messageId: "auto", messageAt: at, direction: "inbound", contact: { email: "dana@acme.test" }, subject: "Away", event: { kind: "inbound_skipped", at, reason: "Automatic reply", autoReply: true } });
    await snoozeReplyThread(db, ACCOUNT, thread.id, new Date(Date.now() + 1e6));
    await snoozeReplyThread(db, ACCOUNT, thread.id, null);
    await closeReplyThread(db, ACCOUNT, thread.id, "not_needed");
    const events = await listReplyEvents(db, ACCOUNT, thread.id);
    expect(events.map((event) => [event.kind, event.fromState, event.toState, event.reason])).toEqual([
      ["message_in", null, "needs_reply", "Asks for a quote"],
      ["message_out", "needs_reply", "waiting", "You wrote last"],
      ["message_in", "waiting", "waiting", "Automatic reply"],
      ["snoozed", "waiting", "waiting", "You snoozed it"],
      ["woken", "waiting", "waiting", "You ended the snooze"],
      ["user_closed", "waiting", "closed", "You marked it as not needed"],
    ]);
    expect((await findReplyThread(db, ACCOUNT, "t1"))!.id).toBe(thread.id);
    expect((await findReplyThread(db, ACCOUNT, thread.id))!.id).toBe(thread.id);
    expect(await findReplyThread(db, "acct_other", thread.id)).toBeNull();
    expect(await listReplyEvents(db, "acct_other", thread.id)).toEqual([]);
  });
});

describe("reminders", () => {
  const DAY = 86_400_000;
  it("make a conversation due after the days set for its status, and never while snoozed or finished", () => {
    const settings = { enabled: true, needsReplyDays: 2, waitingDays: 5, channelId: null };
    const since = new Date("2026-12-01T00:00:00Z");
    expect(dueAt({ state: "needs_reply", since, snoozedUntil: null }, settings)).toEqual(new Date(since.getTime() + 2 * DAY));
    expect(dueAt({ state: "waiting", since, snoozedUntil: null }, settings)).toEqual(new Date(since.getTime() + 5 * DAY));
    expect(dueAt({ state: "waiting", since, snoozedUntil: new Date(since.getTime() + 9 * DAY) }, settings)).toEqual(new Date(since.getTime() + 9 * DAY));
    expect(dueAt({ state: "closed", since, snoozedUntil: null }, settings)).toBeNull();
    expect(dueAt({ state: "waiting", since, snoozedUntil: null }, { ...settings, enabled: false })).toBeNull();
  });

  it("tell the channel once per wait, and once more after a snooze", async () => {
    await db.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint) values ('ch', $1, 'slack', 'Mine', 'paused', 'x', 'x')", [ACCOUNT]);
    await mail("t1", "them");
    await mail("t2", "me");
    const now = new Date();
    await db.query("update reply_threads set since = $1::timestamptz - interval '3 days'", [now]);
    expect(await saveReminderSettings(db, ACCOUNT, { enabled: true, needsReplyDays: 2, waitingDays: 5, channelId: "ch" })).toEqual({ ok: true });
    expect(await saveReminderSettings(db, ACCOUNT, { enabled: true, needsReplyDays: 0, waitingDays: 5, channelId: "ch" })).toMatchObject({ ok: false, field: "needsReplyDays" });
    expect(await saveReminderSettings(db, ACCOUNT, { enabled: true, needsReplyDays: 2, waitingDays: 5, channelId: "nope" })).toMatchObject({ ok: false, field: "channelId" });
    const remind = (at: Date) => db.tx((tx) => queueReminders(tx, ACCOUNT, at));
    expect(await remind(now)).toBe(1); // t1 only: t2 has two more days
    expect(await remind(now)).toBe(0);
    const id = (await row("t1")).id;
    await snoozeReplyThread(db, ACCOUNT, id, new Date(now.getTime() + DAY));
    expect(await remind(now)).toBe(0);
    expect(await remind(new Date(now.getTime() + DAY + 1000))).toBe(1);
    expect((await listReplyEvents(db, ACCOUNT, id)).filter((event) => event.kind === "reminded")).toHaveLength(2);
    const [note] = await db.query("select content from notifications order by created_at limit 1");
    expect(note.content).toMatchObject({ title: "Still needs your reply", from: "dana@acme.test", subject: "Quote", why: "They wrote 3 days ago", path: `/replies/${id}` });
  });
});
