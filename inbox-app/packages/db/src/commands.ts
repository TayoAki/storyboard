import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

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

/** What `policy_reason` says once a person has decided an action that had to ask. The reason it asked stays in `ask_reason`. */
export const APPROVED_REASON = "Approved by user";
export const REJECTED_REASON = "Rejected by user";

/**
 * Approve an action waiting in the review queue. The worker runs it.
 * `policy_reason` becomes "Approved by user" (why it may run now); the reason
 * policy asked is kept in `ask_reason`, and `asked` stays true for good.
 */
export async function approveAction(db: Db, actionId: string, editedParams?: Record<string, string>): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update actions_log set status = 'pending', params = params || $2::jsonb,
         asked = true, ask_reason = coalesce(ask_reason, policy_reason), policy_reason = '${APPROVED_REASON}'
       where id = $1 and status = 'awaiting_approval' returning id`,
      [actionId, JSON.stringify(editedParams ?? {})],
    );
    if (rows.length === 0) return false;
    await enqueue(tx, { type: "execute-action", key: `exec:${actionId}`, payload: { actionId } });
    return true;
  });
}

/** Reject an action waiting in the review queue. It never runs. The reason policy asked is kept in `ask_reason`. */
export async function rejectAction(db: Db, actionId: string): Promise<boolean> {
  return db.tx(async (tx) => {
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
        : has("applied", "undone")
          ? "applied"
          : "skipped";
  await db.query("update decisions set status = $2 where id = $1", [decisionId, status]);
  return status;
}
