import { asksToStop, draftEdits, isAutoReply, readBounce, type Message } from "@app/core";
import {
  claimStep, draftBeingWatched, draftFailed, draftSaved, draftVanished, getAccount, noteAnswer, noteBounce, noteOwnEmail, ownText, prepareStep, queueStep, queueWatch, recordPeopleMessage, sentByTheApp, SEQUENCE_JOBS,
  settleDraft, stepFailed, stepSent, type Db, type EnrollmentRow, type Job, type MailAccount, type SendRow,
} from "@app/db";
import type { MailProvider, MailReader } from "@app/mail";
import { onMessage, registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Follow-up sequences. Every decision is made in packages/db/src/sequence-run.ts;
 * this file does what was decided, in this order, for a step that may send:
 *
 *   1. ask whether it may go on, and write down what it will say
 *   2. look in the mailbox itself for an answer the app has not been told about
 *   3. save the draft
 *   4. look in the mailbox again, and check that the draft is still what was written
 *   5. ask everything once more and claim the send, in one transaction
 *   6. send, once
 *
 * Nothing after the claim is ever repeated without the user's answer.
 */

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isGone = (error: unknown) => /not found|\b404\b/i.test(text(error));

/** What one email means for sequences. Safe to call again for the same email. */
export async function noteForSequences(db: Db, account: MailAccount, message: Message): Promise<void> {
  if (message.isOutbound || same(message.from.email, account.email)) {
    await noteOwnEmail(db, account.id, { messageId: message.id, threadId: message.threadId, to: [...message.to, ...(message.cc ?? [])], subject: message.subject, at: message.receivedAt });
    return;
  }
  const bounce = readBounce(message);
  if (bounce) return void (await noteBounce(db, account.id, { messageId: message.id, threadId: message.threadId, ...bounce }));
  await noteAnswer(db, account.id, { messageId: message.id, threadId: message.threadId, from: message.from.email, at: message.receivedAt, automatic: isAutoReply(message), stop: asksToStop(ownText(message.bodyText)) });
}
onMessage("sequences", ({ engine, account, message }) => noteForSequences(engine.db, account, message));

/** A new email while somebody is in a sequence: looked at before the rules run, and without a model, so an answer stops everything at once. */
async function readAnswer(engine: Engine, job: Job): Promise<void> {
  const { accountId, messageId } = job.payload as { accountId: string; messageId: string };
  const account = await getAccount(engine.db, accountId);
  if (!account || account.status !== "active") return;
  const message = await engine.providerFor(account).getMessage(messageId);
  await recordPeopleMessage(engine.db, account.id, account.email, message);
  await noteForSequences(engine.db, account, message);
}

/**
 * Look in the mailbox for anything since they started that the app has not
 * processed: an answer from any of their addresses, or in a conversation the
 * sequence began; a returned email; an email the user wrote. Whatever is found
 * is noted, and the claim then sees it. Throws when the mailbox cannot be
 * read: a step never goes out unchecked.
 */
async function lookInMailbox(db: Db, reader: MailReader, account: MailAccount, enrollment: EnrollmentRow, addresses: string[]): Promise<void> {
  const known = new Set((await db.query<{ thread_id: string }>("select distinct thread_id from sequence_sends where enrollment_id = $1 and thread_id is not null and status <> 'dropped'", [enrollment.id])).map((row) => row.thread_id));
  const threads = new Set(known);
  for (const address of addresses.slice(0, 5)) {
    for (const thread of (await reader.listThreads({ view: "all", query: address, limit: 15 })).threads) if (thread.latestAt > enrollment.started_at) threads.add(thread.threadId);
  }
  for (const threadId of threads) {
    let messages: Message[];
    try {
      messages = (await reader.getThread(threadId)).messages;
    } catch (error) {
      if (isGone(error)) continue; // only a draft, or deleted
      throw error;
    }
    for (const message of messages.filter((entry) => entry.receivedAt > enrollment.started_at)) {
      const outgoing = message.isOutbound || same(message.from.email, account.email);
      const theirs = outgoing ? [...message.to, ...(message.cc ?? [])].some((to) => addresses.some((address) => same(address, to))) : known.has(threadId) || addresses.some((address) => same(address, message.from.email));
      if (!theirs && !(readBounce(message) && addresses.some((address) => message.bodyText.toLowerCase().includes(address)))) continue;
      if (outgoing && (await sentByTheApp(db, account.id, { messageId: message.id, threadId, to: message.to, subject: message.subject, at: message.receivedAt }))) continue;
      await recordPeopleMessage(db, account.id, account.email, message);
      await noteForSequences(db, account, message);
    }
  }
}

const hourAhead = () => new Date(Date.now() + 3_600_000);

async function runStep(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId, enrollmentId } = job.payload as { accountId: string; enrollmentId: string };
  const account = await getAccount(db, accountId);
  if (!account) return;
  const later = () => db.query("select 1 from sequence_enrollments where id = $1 and status = 'active'", [enrollmentId]).then((rows) => (rows.length ? queueStep(db, accountId, enrollmentId, hourAhead()) : undefined));
  if (account.status !== "active") return void (await later()); // late rather than forgotten
  const provider = engine.providerFor(account);

  const ready = await prepareStep(db, accountId, enrollmentId, String(job.id));
  if (ready.do === "nothing") return;
  const { enrollment, addresses } = ready;
  let send = ready.send;
  try {
    if (ready.do === "write") {
      try {
        await lookInMailbox(db, provider, account, enrollment, addresses);
      } catch (error) {
        // Nothing has happened in the mailbox yet, so this step can simply be prepared again.
        await db.query("update sequence_sends set status = 'dropped', error = $2, finished_at = now() where id = $1 and status = 'saving'", [send.id, `The mailbox could not be read: ${text(error)}`.slice(0, 500)]);
        throw error;
      }
      const saved = await saveStepDraft(db, provider, accountId, send, ready.replyTo);
      if (!saved) return;
      send = saved;
      if (send.mode === "draft") return;
    }
    await lookInMailbox(db, provider, account, enrollment, addresses);
    const draft = await provider.getDraft(send.draft_id!);
    if (!draft) return void (await draftVanished(db, accountId, send.id));
    const edited = draftEdits({ to: [send.to_email], cc: [], subject: send.subject, body: send.body }, draft) !== null;

    const claim = await claimStep(db, accountId, send.id, { edited });
    if (claim === "drop") return void (await provider.deleteDraft(send.draft_id!));
    if (claim !== "send") return;
  } catch (error) {
    // The mailbox could not be read before the claim: nothing was sent. After the last attempt, look again in an hour.
    if (job.attempts < job.max_attempts) throw error;
    return void (await later());
  }

  let result: { messageId: string };
  try {
    result = await provider.sendDraft(send.draft_id!);
  } catch (error) {
    return void (await stepFailed(db, accountId, send, text(error)));
  }
  // If this write fails, the job runs again, finds its own send still "sending", and asks the user. It is not sent twice.
  await stepSent(db, accountId, send, { messageId: result.messageId ?? null });
  await afterSending(db, provider, account, send, result.messageId).catch((error) => console.error("[sequences] could not read back", send.id, text(error)));
}

/** Save the draft, once. When it turns out not to be needed any more, it is taken away again. */
async function saveStepDraft(db: Db, provider: MailProvider, accountId: string, send: SendRow, replyTo: string | null): Promise<SendRow | null> {
  let draftId: string;
  try {
    ({ draftId } = await provider.saveDraft({ to: [send.to_email], subject: send.subject, body: send.body, ...(send.thread_id ? { threadId: send.thread_id } : {}), ...(send.thread_id && replyTo ? { inReplyToMessageId: replyTo } : {}) }));
  } catch (error) {
    await draftFailed(db, accountId, send, text(error));
    return null;
  }
  const threadId = send.thread_id ?? (await provider.getDraft(draftId).catch(() => null))?.threadId ?? null;
  if (!(await draftSaved(db, accountId, send, { draftId, threadId }))) {
    await provider.deleteDraft(draftId);
    return null;
  }
  return { ...send, draft_id: draftId, thread_id: threadId };
}

/** Learn the conversation of what was sent, and put it in the person's history. Nice to have: the send is settled already. */
async function afterSending(db: Db, provider: MailProvider, account: MailAccount, send: SendRow, messageId: string): Promise<void> {
  const message = await provider.getMessage(messageId);
  await db.query("update sequence_sends set thread_id = $2 where id = $1", [send.id, message.threadId]);
  await recordPeopleMessage(db, account.id, account.email, message);
}

/** Has the user sent, or deleted, the draft a sequence left for them? */
async function watchDraft(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId, sendId, looks } = job.payload as { accountId: string; sendId: string; looks: number };
  const send = await draftBeingWatched(db, accountId, sendId);
  const account = send && (await getAccount(db, accountId));
  if (!send || !account) return;
  if (account.status === "active") {
    const outcome = await draftOutcome(db, engine.providerFor(account), account, send);
    if (outcome) return void (await settleDraft(db, accountId, sendId, outcome.what, { at: outcome.at, messageId: outcome.messageId }));
  }
  await queueWatch(db, accountId, sendId, looks + 1);
}

async function draftOutcome(db: Db, provider: MailProvider, account: MailAccount, send: SendRow): Promise<{ what: "sent" | "deleted"; at?: Date; messageId?: string } | null> {
  if (await provider.getDraft(send.draft_id!)) return null;
  const [own] = await db.query<{ finished_at: Date; message_id: string | null }>("select finished_at, result->>'messageId' as message_id from mailbox_batches where mail_account_id = $1 and kind = 'send_draft' and draft_id = $2 and status = 'sent' limit 1", [account.id, send.draft_id]);
  if (own) return { what: "sent", at: own.finished_at, messageId: own.message_id ?? undefined };
  let messages: Message[] = [];
  try {
    if (send.thread_id) messages = (await provider.getThread(send.thread_id)).messages;
  } catch (error) {
    if (!isGone(error)) throw error;
  }
  const sent = messages.find((message) => (message.isOutbound || same(message.from.email, account.email)) && message.receivedAt >= send.created_at && message.to.some((to) => same(to, send.to_email)));
  return sent ? { what: "sent", at: sent.receivedAt, messageId: sent.id } : { what: "deleted" };
}

registerHandler(SEQUENCE_JOBS.step, runStep);
registerHandler(SEQUENCE_JOBS.watch, watchDraft);
registerHandler(SEQUENCE_JOBS.answer, readAnswer);
