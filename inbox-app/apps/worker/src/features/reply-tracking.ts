import { aiConfigFromEnv, draftFollowUp, expectsReply } from "@app/ai";
import { isAutoReply, isValidEmail, type Message, type ModelUsage } from "@app/core";
import {
  applyReplyMessage, automatedSenderReason, bulkHandledReason, closesConversation, coldHandledReason, coldRuleId, daysWaiting, enqueueReplyClassify,
  getAccount, getAccountSettings, getFollowUp, getReplySettings, getReplyThread, getReplyThreadById, isAutomatedAddress, isNeverTracked, REPLY_JOBS,
  type Job, type MailAccount, type ReplyEvent, type ReplyVerdict,
} from "@app/db";
import { onMessage, registerHandler, type MessageContext } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Reply tracking. Keeps one tracker row per thread up to date as mail arrives
 * and leaves, and writes follow-up drafts on request. It never sends mail: the
 * only mailbox calls here are getMessage, saveDraft and applyInverse.
 */
export type ReplyModel = {
  expectsReply(message: Message, ownerEmail: string): Promise<ReplyVerdict & { usage?: ModelUsage }>;
  draftFollowUp(input: { sentMessage: Message; daysWaiting: number; recipientName?: string | null }): Promise<{ body: string; usage?: ModelUsage }>;
};

let model: ReplyModel | null = null;
const replyModel = (): ReplyModel => {
  if (!model) {
    const config = aiConfigFromEnv();
    if (!config.apiKey) throw new ModelNotConfigured();
    model = { expectsReply: (message, owner) => expectsReply(config, message, owner), draftFollowUp: (input) => draftFollowUp(config, input) };
  }
  return model;
};

class ModelNotConfigured extends Error {
  constructor() {
    super("No model key is set (LLM_API_KEY)");
  }
}

/** Swap the model steps (tests use a stub). Pass null to go back to the configured model. */
export function setReplyModel(next: ReplyModel | null): void {
  model = next;
}

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function trackMessage({ engine, account, message, plan }: MessageContext): Promise<void> {
  const { db } = engine;
  const existing = await getReplyThread(db, account.id, message.threadId);
  // Seen already, or older than what was seen: nothing to do, and no model call to pay for.
  if (existing && (existing.last_message_id === message.id || existing.last_message_at > message.receivedAt)) return;

  const settings = await getReplySettings(db, account.id);
  const base = { accountId: account.id, threadId: message.threadId, messageId: message.id, messageAt: message.receivedAt, subject: message.subject };

  if (message.isOutbound || sameAddress(message.from.email, account.email)) {
    const to = message.to.find((address) => !sameAddress(address, account.email)) ?? message.to[0];
    if (!to || sameAddress(to, account.email)) return; // a note to self
    // Nobody will answer a no-reply address, and the user chose not to track some people.
    const untracked = isAutomatedAddress(to) || isNeverTracked(to, settings.neverTrack);
    const event: ReplyEvent = { kind: "outbound", at: message.receivedAt, closes: untracked || closesConversation(message.bodyText) };
    await applyReplyMessage(db, { ...base, direction: "outbound", contact: { email: to }, event });
    return;
  }

  const contact = { email: message.from.email, name: message.from.name ?? null };
  const skip = isNeverTracked(message.from.email, settings.neverTrack)
    ? "You chose not to track this sender"
    : (bulkHandledReason(plan) ?? coldHandledReason(plan, coldRuleId(account.id), (await getAccountSettings(db, account.id)).confidenceThreshold) ?? automatedSenderReason(message));
  if (skip) {
    // An out-of-office note or other automatic reply is not an answer, so it must not end a "waiting on them" wait.
    await applyReplyMessage(db, { ...base, direction: "inbound", contact, event: { kind: "inbound_skipped", at: message.receivedAt, reason: skip, autoReply: isAutoReply(message) } });
    return;
  }

  let event: ReplyEvent;
  let retry = true;
  try {
    const verdict = await replyModel().expectsReply(message, account.email);
    event = { kind: "inbound_judged", at: message.receivedAt, verdict: { expectsReply: verdict.expectsReply, reason: verdict.reason, urgency: verdict.urgency } };
  } catch (error) {
    // Never hold up mail for this. Remember the thread and let a job try again.
    // Without a key a retry cannot succeed, so none is queued; the user can ask again from the screen.
    retry = !(error instanceof ModelNotConfigured);
    if (retry) console.error("[reply-tracking] could not classify", message.id, error instanceof Error ? error.message : error);
    event = { kind: "inbound_unjudged", at: message.receivedAt };
  }
  const { thread } = await applyReplyMessage(db, { ...base, direction: "inbound", contact, event });
  if (retry && event.kind === "inbound_unjudged" && thread?.state === "unclassified") await enqueueReplyClassify(db, account.id, message.threadId, message.id);
}

/**
 * The user said an email is not cold: it may need an answer after all. Only a
 * conversation that was left out because of the filter is looked at again.
 */
export async function trackAfterCold(engine: Engine, account: MailAccount, messageId: string, threadId: string): Promise<void> {
  if (await getReplyThread(engine.db, account.id, threadId)) return;
  const message = await engine.providerFor(account).getMessage(messageId);
  const settings = await getReplySettings(engine.db, account.id);
  if (isNeverTracked(message.from.email, settings.neverTrack)) return;
  const { thread } = await applyReplyMessage(engine.db, {
    accountId: account.id, threadId, messageId, messageAt: message.receivedAt, subject: message.subject, direction: "inbound",
    contact: { email: message.from.email, name: message.from.name ?? null }, event: { kind: "inbound_unjudged", at: message.receivedAt },
  });
  if (thread?.state === "unclassified") await enqueueReplyClassify(engine.db, account.id, threadId, messageId);
}

/** Retry for a thread recorded as "not classified". Throws on a model failure so the queue backs off and tries again. */
async function classifyLater(engine: Engine, job: Job): Promise<void> {
  const { accountId, threadId, messageId } = job.payload as { accountId: string; threadId: string; messageId: string };
  const account = await getAccount(engine.db, accountId);
  if (!account || account.status !== "active") return;
  const thread = await getReplyThread(engine.db, accountId, threadId);
  if (!thread || thread.state !== "unclassified" || thread.last_inbound_message_id !== messageId) return;

  const message = await engine.providerFor(account).getMessage(messageId);
  const verdict = await replyModel().expectsReply(message, account.email);
  await applyReplyMessage(engine.db, {
    accountId, threadId, messageId, messageAt: message.receivedAt, subject: message.subject, direction: "inbound", rejudge: true,
    contact: { email: message.from.email, name: message.from.name ?? null },
    event: { kind: "inbound_judged", at: message.receivedAt, verdict: { expectsReply: verdict.expectsReply, reason: verdict.reason, urgency: verdict.urgency } },
  });
}

const setFollowUp = (engine: Engine, id: string, status: string, extra: { error?: string | null } = {}) =>
  engine.db.query("update reply_followups set status = $2, error = $3 where id = $1", [id, status, extra.error ?? null]);

/**
 * Write a nudge and save it as a draft. The draft is created at most once: if a
 * run was interrupted after asking the mailbox for a draft, the follow-up is
 * marked failed instead of risking a second copy.
 */
async function writeFollowUp(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const followUp = await getFollowUp(db, (job.payload as { followUpId: string }).followUpId);
  if (!followUp || !["queued", "drafting"].includes(followUp.status)) return;
  if (followUp.status === "drafting") {
    await setFollowUp(engine, followUp.id, "failed", { error: "Interrupted while saving the draft. Check your Drafts folder before trying again." });
    return;
  }
  const account = await getAccount(db, followUp.mail_account_id);
  const thread = await getReplyThreadById(db, followUp.mail_account_id, followUp.reply_thread_id);
  if (!account || account.status !== "active" || !thread) return void (await setFollowUp(engine, followUp.id, "failed", { error: "The conversation is no longer available." }));
  if (thread.state !== "waiting") return void (await setFollowUp(engine, followUp.id, "failed", { error: "This conversation is no longer waiting on them." }));
  if (!thread.last_outbound_message_id) return void (await setFollowUp(engine, followUp.id, "failed", { error: "A follow-up draft needs an email you sent in this conversation." }));
  // The recipient is the contact recorded on the tracked thread: the person the user wrote to, or who wrote to them. Never a model's choice.
  const recipient = thread.contact_email;
  if (!isValidEmail(recipient)) return void (await setFollowUp(engine, followUp.id, "failed", { error: "This conversation has no usable address to write to." }));

  const finalAttempt = job.attempts >= job.max_attempts;
  try {
    const provider = engine.providerFor(account);
    const sentMessage = await provider.getMessage(thread.last_outbound_message_id);
    const nudge = await replyModel().draftFollowUp({ sentMessage, daysWaiting: daysWaiting(thread.since, new Date()), recipientName: thread.contact_name });

    const claimed = await db.query("update reply_followups set status = 'drafting' where id = $1 and status = 'queued' returning id", [followUp.id]);
    if (claimed.length === 0) return;
    // A draft on the same conversation, following the user's own last email. This works whether or not the other person has ever written.
    const draft = await provider.saveDraft({
      threadId: thread.thread_id, inReplyToMessageId: thread.last_outbound_message_id, to: [recipient],
      subject: /^re:/i.test(sentMessage.subject) ? sentMessage.subject : `Re: ${sentMessage.subject}`, body: nudge.body,
    });
    await db.query(
      `update reply_followups set status = 'drafted', body = $2, draft_id = $3, inverse = $4, error = null, model = $5, tokens_in = $6, tokens_out = $7, drafted_at = now()
       where id = $1`,
      [followUp.id, nudge.body, draft.draftId, JSON.stringify(draft.inverse ?? { op: "delete_draft", draftId: draft.draftId }), nudge.usage?.model ?? null, nudge.usage?.tokensIn ?? 0, nudge.usage?.tokensOut ?? 0],
    );
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    const current = await getFollowUp(db, followUp.id);
    if (current?.status === "drafting" || finalAttempt) {
      await setFollowUp(engine, followUp.id, "failed", { error: current?.status === "drafting" ? `Could not save the draft: ${text}` : `Could not write the follow-up: ${text}` });
      return;
    }
    throw error; // the model or the mailbox read failed before anything was created: retry
  }
}

/** Delete a follow-up draft the user no longer wants. Deleting is idempotent, so a retry is safe. */
async function undoFollowUp(engine: Engine, job: Job): Promise<void> {
  const followUp = await getFollowUp(engine.db, (job.payload as { followUpId: string }).followUpId);
  if (!followUp || followUp.status !== "undo_requested" || !followUp.inverse) return;
  const account = await getAccount(engine.db, followUp.mail_account_id);
  if (!account) return;
  await engine.providerFor(account).applyInverse(followUp.inverse);
  await engine.db.query("update reply_followups set status = 'undone', body = null, undone_at = now() where id = $1", [followUp.id]);
}

onMessage("reply-tracking", trackMessage);
registerHandler(REPLY_JOBS.classify, classifyLater);
registerHandler(REPLY_JOBS.followUp, writeFollowUp);
registerHandler(REPLY_JOBS.followUpUndo, undoFollowUp);
