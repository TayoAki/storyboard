import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { ApprovalHeld, approvalGate, type Decider, type Gate } from "./team/approvals";

/** The job that runs a delayed action. One per action and due time, so rescheduling queues a new one and the old one finds nothing to do. */
export async function enqueueScheduled(tx: Queryable, actionId: string, runAt: Date): Promise<void> {
  await enqueue(tx, { type: "run-scheduled-action", key: `sched:${actionId}:${runAt.getTime()}`, payload: { actionId }, runAt });
}

/**
 * Record a provider push and queue its processing in one transaction, so an
 * acknowledged push can never be lost. Safe to call twice for the same event.
 */
export async function ingestMessageEvent(
  db: Db,
  input: { accountId: string; provider: string; eventId: string; messageId: string; payload: unknown },
): Promise<{ duplicate: boolean }> {
  return db.tx(async (tx) => {
    const inserted = await tx.query(
      `insert into inbound_events (mail_account_id, provider, provider_event_id, payload, message_id)
       values ($1, $2, $3, $4, $5) on conflict (provider, provider_event_id) do nothing returning id`,
      [input.accountId, input.provider, input.eventId, JSON.stringify(input.payload), input.messageId],
    );
    await enqueue(tx, {
      type: "process-message",
      key: `msg:${input.accountId}:${input.messageId}`,
      payload: { accountId: input.accountId, messageId: input.messageId },
    });
    return { duplicate: inserted.length === 0 };
  });
}

/** The worker's job for a notice whose message id is not the one the app goes by. */
export const ARRIVAL_JOB = "mail-arrived";

/**
 * Take in a notice from Outlook. Its message id changes when the email is
 * moved, so the worker first asks for the lasting one (apps/worker/src/
 * features/arrivals.ts). Safe to call twice for the same notice.
 */
export async function noteArrival(db: Queryable, input: { accountId: string; provider: string; eventId: string; messageId: string; payload: unknown }): Promise<void> {
  await enqueue(db, { type: ARRIVAL_JOB, key: `${ARRIVAL_JOB}:${input.eventId}`, payload: { accountId: input.accountId, provider: input.provider, eventId: input.eventId, messageId: input.messageId, payload: input.payload } });
}

/** What `policy_reason` says once a person has decided an action that had to ask. The reason it asked stays in `ask_reason`. */
export const APPROVED_REASON = "Approved by user";
export const REJECTED_REASON = "Rejected by user";

/**
 * Approve an action waiting in the review queue. The worker runs it, or
 * schedules it when the rule gave it a delay (counted from the approval).
 * `policy_reason` becomes "Approved by user" (why it may run now); the reason
 * policy asked is kept in `ask_reason`, and `asked` stays true for good.
 *
 * `by` is who approves; without it, the person the request is for. Throws
 * ApprovalHeld when that person may not approve this, or when a second person
 * has to approve it too: nothing runs then.
 */
export async function approveAction(db: Db, actionId: string, editedParams?: Record<string, string>, by?: Decider): Promise<boolean> {
  const result = await db.tx(async (tx): Promise<boolean | Gate> => {
    // A first approval is stored here, so being held must not roll the transaction back.
    const gate = await approvalGate(tx, actionId, "approve", editedParams ?? {}, by);
    if (!gate.go) return gate;
    const rows = await tx.query(
      `update actions_log set status = case when delay_minutes > 0 then 'scheduled' else 'pending' end, params = params || $2::jsonb,
         run_at = case when delay_minutes > 0 then date_trunc('milliseconds', now()) + make_interval(mins => delay_minutes) end,
         asked = true, ask_reason = coalesce(ask_reason, policy_reason), policy_reason = '${APPROVED_REASON}'
       where id = $1 and status = 'awaiting_approval' returning id, run_at, decision_id`,
      [actionId, JSON.stringify(editedParams ?? {})],
    );
    if (rows.length === 0) return false;
    if (rows[0].run_at) {
      await enqueueScheduled(tx, actionId, rows[0].run_at);
      await refreshDecisionStatus(tx, rows[0].decision_id);
      return true;
    }
    await enqueue(tx, { type: "execute-action", key: `exec:${actionId}`, payload: { actionId } });
    return true;
  });
  if (typeof result === "object") throw result.go ? new Error("unreachable") : new ApprovalHeld(result.outcome, result.message);
  return result;
}

/** Reject an action waiting in the review queue. It never runs. The reason policy asked is kept in `ask_reason`. Throws ApprovalHeld when `by` may not decide. */
export async function rejectAction(db: Db, actionId: string, by?: Decider): Promise<boolean> {
  return db.tx(async (tx) => {
    const gate = await approvalGate(tx, actionId, "reject", {}, by);
    if (!gate.go) throw new ApprovalHeld(gate.outcome, gate.message);
    const rows = await tx.query(
      `update actions_log set status = 'rejected', asked = true, ask_reason = coalesce(ask_reason, policy_reason), policy_reason = '${REJECTED_REASON}'
       where id = $1 and status = 'awaiting_approval' returning decision_id`,
      [actionId],
    );
    if (rows.length === 0) return false;
    await refreshDecisionStatus(tx, rows[0].decision_id);
    return true;
  });
}

/**
 * SQL condition (alias `d` for decisions) for an email that may be processed
 * again: its only decision is "no rule matched" or "skipped", and it has no
 * actions of any kind. An email with a real action is never reprocessed.
 */
export const REPROCESSABLE = `d.status in ('no_match', 'skipped') and not exists (select 1 from actions_log a where a.decision_id = d.id)`;

/** The job key for one reprocess request. A different `requestId` is a different request. */
export const reprocessJobKey = (accountId: string, messageId: string, requestId: string) => `msg:${accountId}:${messageId}:re:${requestId}`;

/**
 * Ask the worker to run the rules again on an email it has already seen.
 * Only allowed while the email's decision is "no rule matched" or "skipped"
 * with no actions; returns false otherwise, and when this `requestId` was
 * already queued for the email. The worker checks again before replacing
 * anything, so a decision that gained actions in the meantime is left alone.
 * Pass a transaction to queue it together with other writes.
 */
export async function requestReprocess(db: Queryable, input: { accountId: string; messageId: string; requestId: string }): Promise<boolean> {
  const eligible = await db.query(`select 1 from decisions d where d.mail_account_id = $1 and d.message_id = $2 and ${REPROCESSABLE}`, [input.accountId, input.messageId]);
  if (eligible.length === 0) return false;
  return enqueue(db, {
    type: "process-message",
    key: reprocessJobKey(input.accountId, input.messageId, input.requestId),
    payload: { accountId: input.accountId, messageId: input.messageId, reprocess: true },
  });
}

/** Ask the worker to reverse an applied action. Only reversible actions have an inverse. */
export async function requestUndo(db: Db, actionId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "select id from actions_log where id = $1 and status = 'applied' and inverse is not null and undone_at is null",
      [actionId],
    );
    if (rows.length === 0) return false;
    await enqueue(tx, { type: "undo-action", key: `undo:${actionId}`, payload: { actionId } });
    return true;
  });
}

export const CANCELLED_BY_USER = "Cancelled by user";

/** Cancel a delayed action before it runs. Returns false when it is not scheduled any more. */
export async function cancelScheduledAction(db: Db, actionId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "update actions_log set status = 'cancelled', policy_reason = $2 where id = $1 and status = 'scheduled' returning decision_id",
      [actionId, CANCELLED_BY_USER],
    );
    if (rows.length === 0) return false;
    await refreshDecisionStatus(tx, rows[0].decision_id);
    return true;
  });
}

/** Move a delayed action to another time. A time in the past runs it now. Its "cancel if" conditions still apply. */
export async function rescheduleAction(db: Db, actionId: string, runAt: Date): Promise<boolean> {
  return db.tx(async (tx) => {
    const at = new Date(Math.max(runAt.getTime(), Date.now()));
    const rows = await tx.query("update actions_log set run_at = $2 where id = $1 and status = 'scheduled' returning id", [actionId, at]);
    if (rows.length === 0) return false;
    await enqueueScheduled(tx, actionId, at);
    return true;
  });
}

/** Derive a decision's status from its actions. */
export async function refreshDecisionStatus(db: Queryable, decisionId: string): Promise<string> {
  const statuses = (await db.query<{ status: string }>("select status from actions_log where decision_id = $1", [decisionId])).map((r) => r.status);
  const has = (...wanted: string[]) => statuses.some((status) => wanted.includes(status));
  const status = has("failed", "unknown")
    ? "failed"
    : has("awaiting_approval")
      ? "awaiting_approval"
      : has("pending", "executing")
        ? "planned"
        : has("scheduled")
          ? "scheduled"
        : has("applied", "undone")
          ? "applied"
          : "skipped";
  await db.query("update decisions set status = $2 where id = $1", [decisionId, status]);
  return status;
}
