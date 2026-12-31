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
      `insert into inbound_events (mail_account_id, provider, provider_event_id, payload)
       values ($1, $2, $3, $4) on conflict (provider, provider_event_id) do nothing returning id`,
      [input.accountId, input.provider, input.eventId, JSON.stringify(input.payload)],
    );
    await enqueue(tx, {
      type: "process-message",
      key: `msg:${input.accountId}:${input.messageId}`,
      payload: { accountId: input.accountId, messageId: input.messageId },
    });
    return { duplicate: inserted.length === 0 };
  });
}

/** Approve an action waiting in the review queue. The worker runs it. */
export async function approveAction(db: Db, actionId: string, editedParams?: Record<string, string>): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update actions_log set status = 'pending', params = params || $2::jsonb, policy_reason = 'Approved by user'
       where id = $1 and status = 'awaiting_approval' returning id`,
      [actionId, JSON.stringify(editedParams ?? {})],
    );
    if (rows.length === 0) return false;
    await enqueue(tx, { type: "execute-action", key: `exec:${actionId}`, payload: { actionId } });
    return true;
  });
}

export async function rejectAction(db: Db, actionId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "update actions_log set status = 'rejected', policy_reason = 'Rejected by user' where id = $1 and status = 'awaiting_approval' returning decision_id",
      [actionId],
    );
    if (rows.length === 0) return false;
    await refreshDecisionStatus(tx, rows[0].decision_id);
    return true;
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
