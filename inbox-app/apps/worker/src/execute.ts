import type { CancelCondition, TIER } from "@app/core";
import { enqueue, getAccount, refreshDecisionStatus, type Db, type Job, type MailAccount } from "@app/db";
import { moveToFolder, type Inverse, type MailProvider } from "@app/mail";
import { actionImplementation } from "./hooks";
import type { Engine } from "./pipeline";

/** Running actions that policy or a person has allowed: at once, when due, or in reverse. Deciding is pipeline.ts. */

export type ActionRow = { id: string; decision_id: string; type: keyof typeof TIER; tier: number; params: Record<string, string>; status: string };

export const isFinalAttempt = (job?: Job) => !job || job.attempts >= job.max_attempts;

/**
 * Run one action. Reversible actions are idempotent and retried on failure.
 * Outbound actions are attempted at most once: if a previous run was
 * interrupted mid-send, the action is marked "unknown" rather than risk a
 * duplicate email. The claim (`pending` to `executing`) is one guarded update,
 * so when two jobs hold the same outbound action only one of them sends.
 */
export async function executeAction(engine: Engine, provider: MailProvider, account: MailAccount, messageId: string, action: ActionRow, finalAttempt: boolean): Promise<void> {
  const { db } = engine;
  const outbound = action.tier === 2;
  const set = (status: string, extra: { error?: string | null; inverse?: Inverse | FeatureInverse | null; result?: unknown } = {}) =>
    db.query(
      `update actions_log set status = $2, error = $3, inverse = $4, result = $5,
         applied_at = case when $2 = 'applied' then now() else applied_at end where id = $1`,
      [action.id, status, extra.error ?? null, extra.inverse ? JSON.stringify(extra.inverse) : null, extra.result ? JSON.stringify(extra.result) : null],
    );

  if (action.status === "executing" && outbound) {
    await db.query("update actions_log set status = 'unknown', error = 'Interrupted while sending. Not retried, to avoid sending twice. Check the Sent folder.' where id = $1 and status = 'executing'", [action.id]);
    return;
  }

  // Reserve the lead before sending, so two jobs can never email the same lead.
  if (action.type === "send_lead_email") {
    const reserved = await db.tx(async (tx) => {
      const rows = await tx.query(
        "insert into leads_contacted (mail_account_id, email, action_id) values ($1, $2, $3) on conflict do nothing returning email",
        [account.id, action.params.to!.toLowerCase(), action.id],
      );
      if (rows.length > 0) await tx.query("update actions_log set status = 'executing' where id = $1", [action.id]);
      return rows.length > 0;
    });
    if (!reserved) {
      await db.query("update actions_log set status = 'skipped', policy_reason = 'This lead was already contacted' where id = $1 and status = 'pending'", [action.id]);
      return;
    }
  } else {
    const claimed = await db.query("update actions_log set status = 'executing' where id = $1 and (status = 'pending' or (not $2 and status = 'executing')) returning id", [action.id, outbound]);
    if (claimed.length === 0) return; // another job has it, or it is no longer waiting to run
  }

  try {
    const { params } = action;
    switch (action.type) {
      case "label":
        return void (await set("applied", { inverse: await provider.addLabel(messageId, params.label ?? "Labelled") }));
      case "archive":
        return void (await set("applied", { inverse: await provider.archive(messageId) }));
      case "mark_read":
        return void (await set("applied", { inverse: await provider.markRead(messageId) }));
      case "star":
        return void (await set("applied", { inverse: await provider.star(messageId) }));
      case "draft_reply": {
        const draft = await provider.createDraft(messageId, params.body ?? "");
        return void (await set("applied", { inverse: draft.inverse, result: { draftId: draft.draftId } }));
      }
      case "reply":
        return void (await set("applied", { result: await provider.reply(messageId, params.body ?? "") }));
      case "forward":
        return void (await set("applied", { result: params.note?.trim() ? await forwardWithNote(provider, messageId, params.to!, params.note) : await provider.forward(messageId, params.to!) }));
      case "move_folder":
        if (!params.folder) throw new Error("The rule does not say which folder");
        return void (await set("applied", { inverse: await moveToFolder(provider, messageId, params.folder) }));
      case "mark_spam":
        return void (await set("applied", { inverse: await provider.markSpam(messageId) }));
      case "send_lead_email":
        return void (await set("applied", { result: await provider.send({ to: params.to!, subject: params.subject ?? "", body: params.body ?? "" }) }));
      default: {
        const implementation = actionImplementation(action.type);
        if (!implementation) throw new Error("This kind of action is not available on this server");
        const done = await implementation.run({ engine, account, provider, messageId, actionId: action.id, params });
        const inverse = done.inverse ?? (done.undoData && implementation.undo ? { op: "feature" as const, data: done.undoData } : null);
        return void (await set("applied", { inverse, result: done.result }));
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (outbound || finalAttempt) {
      // Outbound: never auto-retried. Reversible: out of attempts.
      await set("failed", { error: message });
      return;
    }
    await set("pending", { error: message });
    throw error; // the job retries with backoff
  }
}

/**
 * Forward with a note above the email. A provider's own forward takes no text,
 * so this sends a new email that quotes the original. Attachments stay behind,
 * and the note control in the rule builder says so.
 */
async function forwardWithNote(provider: MailProvider, messageId: string, to: string, note: string): Promise<{ messageId: string }> {
  const original = await provider.getMessage(messageId);
  const from = original.from.name ? `${original.from.name} <${original.from.email}>` : original.from.email;
  const head = ["---------- Forwarded message ----------", `From: ${from}`, `Date: ${original.receivedAt.toUTCString()}`, `Subject: ${original.subject}`, `To: ${original.to.join(", ")}`];
  return provider.send({ to, subject: /^fwd?:/i.test(original.subject) ? original.subject : `Fwd: ${original.subject}`, body: `${note.trim()}\n\n${head.join("\n")}\n\n${original.bodyText}` });
}

/** Reversed by the feature that ran the action, not by the mail provider. */
type FeatureInverse = { op: "feature"; data: Record<string, unknown> };

async function loadAction(db: Db, actionId: string) {
  return (
    await db.query<ActionRow & { inverse: Inverse | FeatureInverse | null; cancel_if: CancelCondition[]; run_at: Date | null; undone_at: Date | null; mail_account_id: string; message_id: string }>(
      `select a.*, d.mail_account_id, d.message_id from actions_log a join decisions d on d.id = a.decision_id where a.id = $1`,
      [actionId],
    )
  )[0];
}

/** Run an action the user approved in the review queue. */
export async function executeApproved(engine: Engine, payload: { actionId: string }, job?: Job): Promise<void> {
  const action = await loadAction(engine.db, payload.actionId);
  if (!action || !["pending", "executing"].includes(action.status)) return;
  const account = await getAccount(engine.db, action.mail_account_id);
  if (!account) return;
  try {
    await executeAction(engine, engine.providerFor(account), account, action.message_id, action, isFinalAttempt(job));
  } finally {
    await refreshDecisionStatus(engine.db, action.decision_id);
  }
}

/** Why a delayed action is no longer needed, or null when it should run. */
async function cancelReason(provider: MailProvider, account: MailAccount, messageId: string, conditions: CancelCondition[]): Promise<string | null> {
  if (conditions.length === 0) return null;
  const message = await provider.getMessage(messageId);
  if (conditions.includes("starred") && message.isStarred) return "Cancelled: you starred the email";
  if (conditions.includes("read") && message.isRead) return "Cancelled: you read the email";
  if (conditions.includes("replied")) {
    const thread = await provider.getThread(message.threadId);
    if (thread.messages.some((other) => other.isOutbound && other.receivedAt > message.receivedAt)) return `Cancelled: ${account.email} replied`;
  }
  return null;
}

/** Due while the mailbox is disconnected: look again in an hour, so the action is late rather than forgotten. */
async function waitForMailbox(db: Db, actionId: string): Promise<void> {
  const runAt = new Date(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000);
  await enqueue(db, { type: "run-scheduled-action", key: `sched:${actionId}:wait:${runAt.getTime()}`, payload: { actionId }, runAt });
}

/**
 * Run a delayed action that has come due. Moving `scheduled` to `pending` is a
 * single guarded update, so an action cancelled at the last moment, moved to a
 * later time, or picked up by two jobs runs at most once.
 */
export async function runScheduledAction(engine: Engine, payload: { actionId: string }, job?: Job): Promise<void> {
  const { db } = engine;
  const action = await loadAction(db, payload.actionId);
  if (!action) return;
  if (action.status === "scheduled") {
    if (action.run_at && action.run_at.getTime() > Date.now()) return; // moved later; that time has its own job
    const account = await getAccount(db, action.mail_account_id);
    if (!account) return;
    if (account.status !== "active") return void (await waitForMailbox(db, action.id));
    let reason: string | null;
    try {
      reason = await cancelReason(engine.providerFor(account), account, action.message_id, action.cancel_if);
    } catch (error) {
      if (!isFinalAttempt(job)) throw error;
      // Never act on a condition that could not be checked.
      await db.query("update actions_log set status = 'failed', error = $2 where id = $1 and status = 'scheduled'", [action.id, `Could not check whether it was still needed: ${error instanceof Error ? error.message : String(error)}`]);
      await refreshDecisionStatus(db, action.decision_id);
      return;
    }
    const moved = await db.query(
      `update actions_log set status = $2, policy_reason = coalesce($3, policy_reason) where id = $1 and status = 'scheduled' and run_at <= now() returning id`,
      [action.id, reason ? "cancelled" : "pending", reason],
    );
    if (moved.length === 0) return;
    if (reason) return void (await refreshDecisionStatus(db, action.decision_id));
  }
  await executeApproved(engine, payload, job);
}

/** Reverse an applied, reversible action. */
export async function undoAction(engine: Engine, payload: { actionId: string }): Promise<void> {
  const action = await loadAction(engine.db, payload.actionId);
  if (!action || action.status !== "applied" || !action.inverse || action.undone_at) return;
  const account = await getAccount(engine.db, action.mail_account_id);
  if (!account) return;
  const provider = engine.providerFor(account);
  if (action.inverse.op === "feature") {
    const undo = actionImplementation(action.type)?.undo;
    if (!undo) throw new Error("This kind of action is not available on this server");
    await undo({ engine, account, provider, messageId: action.message_id, actionId: action.id, params: action.params }, action.inverse.data);
  } else {
    await provider.applyInverse(action.inverse);
  }
  await engine.db.query("update actions_log set status = 'undone', undone_at = now() where id = $1", [action.id]);
  await refreshDecisionStatus(engine.db, action.decision_id);
}
