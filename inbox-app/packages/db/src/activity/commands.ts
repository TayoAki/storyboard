import { randomUUID } from "node:crypto";
import { checkEdit, type FilledField } from "@app/core";
import { approveAction, refreshDecisionStatus, rejectAction, requestUndo } from "../commands";
import { currentActor } from "../actor";
import { listCategories } from "../categories";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import { ApprovalHeld, type Decider } from "../team/approvals";

/** Action types whose text the user may edit before approving. The recipient is never editable. */
export const EDITABLE_TEXT: Record<string, ("subject" | "body")[]> = {
  send_lead_email: ["subject", "body"],
  reply: ["body"],
  draft_reply: ["body"],
};

type OwnedAction = {
  id: string;
  decision_id: string;
  type: string;
  tier: number;
  status: string;
  params: Record<string, string>;
  policy_reason: string;
  has_inverse: boolean;
  undone_at: Date | null;
  owner: string;
  filled: FilledField[] | null;
};

/** Loads actions by id, but only those that belong to the account. Unknown and foreign ids are simply absent. */
async function ownedActions(db: Queryable, accountId: string, ids: string[]): Promise<Map<string, OwnedAction>> {
  const rows = await db.query<OwnedAction>(
    `select a.id, a.decision_id, a.type, a.tier, a.status, a.params, a.policy_reason, a.filled, (a.inverse is not null) as has_inverse, a.undone_at, m.email as owner
     from actions_log a join decisions d on d.id = a.decision_id join mail_accounts m on m.id = d.mail_account_id
     where a.id = any($1) and d.mail_account_id = $2`,
    [ids, accountId],
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** Callers name the mailbox's address as the actor; in a mailbox several people share, the person the request is for is written instead. */
export async function recordActionEvent(
  db: Queryable,
  event: { accountId: string; decisionId: string; actionId: string | null; kind: string; actor?: string | null; detail?: Record<string, unknown>; apiKeyId?: string },
): Promise<void> {
  await db.query(
    "insert into action_events (mail_account_id, decision_id, action_id, kind, actor, detail, api_key_id) values ($1, $2, $3, $4, $5, $6, $7)",
    [event.accountId, event.decisionId, event.actionId, event.kind, event.apiKeyId ? (event.actor ?? null) : (currentActor()?.email ?? event.actor ?? null), JSON.stringify(event.detail ?? {}), event.apiKeyId ?? null],
  );
}

export type BulkItem = { id: string; decision: "approve" | "reject"; edited?: { subject?: string; body?: string; /** Another text for the field the AI filled in: a label, folder, category or note. */ value?: string } };
export type BulkResult = {
  id: string;
  ok: boolean;
  /** approved | rejected | needs_second (approved, but one more person has to) | already_approved | already_rejected | not_allowed | not_found | not_waiting | invalid_edit | error */
  outcome: string;
  /** Set on an approval whose rule waits before acting: when it will run. */
  runAt?: string;
  /** Plain words for the user when ok is false, and for "needs_second". */
  message?: string;
};

/**
 * Approve or reject many review-queue items. Each item succeeds or fails on its
 * own, and the result says which. Ids that are not the account's are reported
 * as not found and nothing is done for them. Sending the same request again is
 * safe: an item that was already decided the same way reports success without
 * doing anything a second time.
 */
export async function bulkDecide(db: Db, accountId: string, items: BulkItem[], by?: Decider): Promise<BulkResult[]> {
  const owned = await ownedActions(db, accountId, items.map((item) => item.id));
  const results: BulkResult[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const action = owned.get(item.id);
    if (!action) {
      results.push({ id: item.id, ok: false, outcome: "not_found", message: "This item was not found." });
      continue;
    }
    try {
      results.push(await decideOne(db, accountId, action, item, by));
    } catch (error) {
      if (error instanceof ApprovalHeld) {
        results.push({ id: item.id, ok: error.outcome === "needs_second", outcome: error.outcome, message: error.message });
        continue;
      }
      results.push({ id: item.id, ok: false, outcome: "error", message: error instanceof Error ? error.message : "Something went wrong." });
    }
  }
  return results;
}

const READ_THE_CALL = "A call to a connected tool can only be approved under Connected tools, Waiting. That screen shows exactly what would be sent, and to whom.";
const toolCallWasRead = async (db: Queryable, actionId: string) =>
  (await db.query("select 1 from tool_calls where action_id = $1 and status = 'approved' and approved_digest = digest", [actionId])).length > 0;

async function decideOne(db: Db, accountId: string, action: OwnedAction, item: BulkItem, by?: Decider): Promise<BulkResult> {
  const approve = item.decision === "approve";
  // Only the text fields this action type really has; never the recipient.
  const edited: Record<string, string> = {};
  for (const field of EDITABLE_TEXT[action.type] ?? []) {
    const value = item.edited?.[field];
    if (typeof value === "string" && value !== action.params[field]) edited[field] = value;
  }

  if (approve && typeof item.edited?.value === "string") {
    // Only what the AI wrote may be changed, never the recipient beside it, and only within the rule's own limits.
    const field = action.filled?.find((entry) => entry.kind !== "guidance" && entry.result !== null);
    const checked = field
      ? checkEdit(field, item.edited.value, field.kind === "category" ? (await listCategories(db, accountId)).map((category) => category.name) : [])
      : ({ ok: false, problem: "This action has no text from the AI to change." } as const);
    if (!checked.ok) return { id: action.id, ok: false, outcome: "invalid_edit", message: checked.problem };
    if (checked.value !== action.params[field!.param]) edited[field!.param] = checked.value;
  }

  // The database refuses this as well; asking first turns a crash into an answer.
  if (approve && action.type === "call_tool" && !(await toolCallWasRead(db, action.id))) return { id: action.id, ok: false, outcome: "not_waiting", message: READ_THE_CALL };

  const done = approve ? await approveAction(db, action.id, edited, by) : await rejectAction(db, action.id, by);
  if (done) {
    await recordActionEvent(db, {
      accountId, decisionId: action.decision_id, actionId: action.id, kind: approve ? "approved" : "rejected", actor: by?.actor?.email ?? action.owner,
      detail: Object.keys(edited).length ? { edited: Object.keys(edited) } : {},
    });
    const [row] = await db.query<{ run_at: Date | null }>("select run_at from actions_log where id = $1", [action.id]);
    return { id: action.id, ok: true, outcome: approve ? "approved" : "rejected", ...(approve && row?.run_at ? { runAt: row.run_at.toISOString() } : {}) };
  }

  // It was not waiting any more. Find out how it was decided, so a repeated request is not an error.
  const [now] = await db.query<{ status: string; policy_reason: string }>("select status, policy_reason from actions_log where id = $1", [action.id]);
  const wasApproved = now?.policy_reason === "Approved by user";
  const wasRejected = now?.status === "rejected" && now.policy_reason === "Rejected by user";
  if (approve && wasApproved) return { id: action.id, ok: true, outcome: "already_approved" };
  if (!approve && wasRejected) return { id: action.id, ok: true, outcome: "already_rejected" };
  const message = wasApproved
    ? "This was already approved, so it cannot be rejected."
    : wasRejected
      ? "This was already rejected. It will not run."
      : "This is no longer waiting for approval.";
  return { id: action.id, ok: false, outcome: "not_waiting", message };
}

export type UndoAllResult = {
  /** Undo was requested for these. The worker reverses them within moments. */
  requested: { id: string; type: string; params: Record<string, string> }[];
  /** Applied or in-flight actions that were left as they are, each with the reason. */
  notUndone: { id: string; type: string; params: Record<string, string>; reason: string }[];
  alreadyUndone: number;
};

const NOT_UNDONE_REASON: Record<string, string> = {
  pending: "It has not run yet. Try again in a moment.",
  scheduled: "It has not run yet: it is scheduled for later. Cancel it to stop it.",
  executing: "It is running right now. Try again in a moment.",
  awaiting_approval: "It has not run: it is waiting for your approval. Reject it to cancel it.",
  failed: "It failed, so there is nothing to undo.",
  unknown: "It may have been sent. An email cannot be unsent.",
};

/**
 * Request undo for every action of one email that can be reversed, and say
 * what was left alone and why. Returns null when the email is not the
 * account's. Safe to repeat: an undo is queued once per action.
 */
export async function undoAllForDecision(db: Db, accountId: string, decisionId: string): Promise<UndoAllResult | null> {
  const [decision] = await db.query<{ id: string; owner: string }>(
    "select d.id, m.email as owner from decisions d join mail_accounts m on m.id = d.mail_account_id where d.id = $1 and d.mail_account_id = $2",
    [decisionId, accountId],
  );
  if (!decision) return null;
  const actions = await db.query<{ id: string; type: string; tier: number; status: string; params: Record<string, string>; has_inverse: boolean }>(
    "select id, type, tier, status, params, (inverse is not null) as has_inverse from actions_log where decision_id = $1 order by position",
    [decisionId],
  );

  const result: UndoAllResult = { requested: [], notUndone: [], alreadyUndone: 0 };
  for (const action of actions) {
    const brief = { id: action.id, type: action.type, params: action.params };
    if (action.status === "undone") {
      result.alreadyUndone++;
    } else if (action.status === "applied" && action.has_inverse) {
      const outcome = await undoOne(db, accountId, decisionId, action.id, decision.owner);
      if (outcome === "requested") result.requested.push(brief);
      else if (outcome === "stuck") result.notUndone.push({ ...brief, reason: "An earlier undo failed after several tries. Retry it from the Failures screen." });
      else result.alreadyUndone++;
    } else if (action.status === "applied") {
      result.notUndone.push({ ...brief, reason: action.tier >= 2 ? "It was already sent. An email cannot be unsent." : action.type === "add_to_digest" ? "The digest that lists it was already sent." : "This kind of action cannot be reversed." });
    } else if (NOT_UNDONE_REASON[action.status]) {
      result.notUndone.push({ ...brief, reason: NOT_UNDONE_REASON[action.status]! });
    }
    // Skipped and rejected actions never ran, so there is nothing to report.
  }
  return result;
}

/** Requests one undo and notices when the undo job for this action has already died. */
async function undoOne(db: Db, accountId: string, decisionId: string, actionId: string, actor: string): Promise<"requested" | "stuck" | "gone"> {
  const [before] = await db.query<{ status: string }>("select status from jobs where key = $1", [`undo:${actionId}`]);
  if (before?.status === "dead") return "stuck";
  if (!(await requestUndo(db, actionId))) return "gone"; // undone in the meantime
  if (!before) await recordActionEvent(db, { accountId, decisionId, actionId, kind: "undo_requested", actor });
  return "requested";
}

export type CommandResult = { ok: true } | { ok: false; code: "not_found" | "not_applicable" | "needs_confirmation"; message: string };

/**
 * Run a failed reversible action again. Reversible actions are idempotent, so
 * this is always safe. Outbound actions are refused here: they go through
 * resolveOutbound, which needs the user to say the email was not sent.
 */
export async function retryFailedAction(db: Db, accountId: string, actionId: string): Promise<CommandResult> {
  const action = (await ownedActions(db, accountId, [actionId])).get(actionId);
  if (!action) return { ok: false, code: "not_found", message: "This item was not found." };
  if (action.tier >= 2) {
    return { ok: false, code: "needs_confirmation", message: "This sends an email. Check your Sent folder first, then say whether it was sent." };
  }
  return db.tx(async (tx): Promise<CommandResult> => {
    const rows = await tx.query(
      "update actions_log set status = 'pending', error = null where id = $1 and status = 'failed' and tier < 2 returning id",
      [actionId],
    );
    if (rows.length === 0) return { ok: false, code: "not_applicable", message: "This is no longer marked as failed." };
    await enqueue(tx, { type: "execute-action", key: `exec:${actionId}:retry:${randomUUID()}`, payload: { actionId } });
    await recordActionEvent(tx, { accountId, decisionId: action.decision_id, actionId, kind: "retry_requested", actor: action.owner });
    await refreshDecisionStatus(tx, action.decision_id);
    return { ok: true };
  });
}

/**
 * Settle an outbound action that failed or was left unconfirmed, after the user
 * has checked their Sent folder.
 *
 * - "was_sent": record it as done. Nothing is sent.
 * - "not_sent_send_now": queue it to be sent. This is the only way such an
 *   action is ever sent again, and it takes this explicit answer from the user.
 */
export async function resolveOutbound(
  db: Db,
  accountId: string,
  actionId: string,
  resolution: "was_sent" | "not_sent_send_now",
): Promise<CommandResult> {
  const action = (await ownedActions(db, accountId, [actionId])).get(actionId);
  if (!action) return { ok: false, code: "not_found", message: "This item was not found." };
  if (action.tier < 2) return { ok: false, code: "not_applicable", message: "This action does not send anything. Use Retry instead." };

  return db.tx(async (tx): Promise<CommandResult> => {
    const stillOpen = "id = $1 and tier >= 2 and status in ('unknown', 'failed')";
    const gone: CommandResult = { ok: false, code: "not_applicable", message: "This was already settled." };

    if (resolution === "was_sent") {
      const rows = await tx.query(
        `update actions_log set status = 'applied', error = null, applied_at = coalesce(applied_at, now()),
           result = coalesce(result, '{}'::jsonb) || '{"confirmedByUser": true}'::jsonb
         where ${stillOpen} returning id`,
        [actionId],
      );
      if (rows.length === 0) return gone;
      await recordActionEvent(tx, { accountId, decisionId: action.decision_id, actionId, kind: "confirmed_sent", actor: action.owner });
    } else {
      const rows = await tx.query(`update actions_log set status = 'pending', error = null where ${stillOpen} returning id`, [actionId]);
      if (rows.length === 0) return gone;
      // The interrupted attempt reserved this lead so nobody else would email them. Release
      // that reservation (only our own), or the worker would skip the send as a duplicate.
      await tx.query("delete from leads_contacted where mail_account_id = $1 and action_id = $2", [accountId, actionId]);
      await enqueue(tx, { type: "execute-action", key: `exec:${actionId}:resend:${randomUUID()}`, payload: { actionId } });
      await recordActionEvent(tx, { accountId, decisionId: action.decision_id, actionId, kind: "resend_requested", actor: action.owner });
    }
    await refreshDecisionStatus(tx, action.decision_id);
    return { ok: true };
  });
}

/** Put one of the account's dead jobs back in the queue. Jobs of other accounts are reported as not found. */
export async function retryOwnedDeadJob(db: Queryable, accountId: string, jobId: string): Promise<CommandResult> {
  if (!/^\d{1,18}$/.test(jobId)) return { ok: false, code: "not_found", message: "This item was not found." };
  const rows = await db.query(
    `update jobs j set status = 'queued', attempts = 0, run_at = now(), finished_at = null
     where j.id = $2 and j.status = 'dead' and (j.payload->>'accountId' = $1 or exists (
       select 1 from actions_log a join decisions d on d.id = a.decision_id
       where a.id = j.payload->>'actionId' and d.mail_account_id = $1))
     returning j.id`,
    [accountId, jobId],
  );
  if (rows.length > 0) return { ok: true };
  return { ok: false, code: "not_found", message: "This item was not found, or it is already back in the queue." };
}
