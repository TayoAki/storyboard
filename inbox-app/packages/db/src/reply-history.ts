import type { Queryable } from "./db";
import type { ClosedReason, ReplyState } from "./reply-logic";
import type { ReplyThread } from "./replies";

/** What happened to a tracked conversation, and why. Written in the same transaction as the change it records. */
export type ReplyEventKind = "message_in" | "message_out" | "rechecked" | "user_closed" | "user_reopened" | "snoozed" | "woken" | "reminded" | "started";
export type ReplyHistoryEvent = {
  id: string; kind: ReplyEventKind; fromState: ReplyState | null; toState: ReplyState; closedReason: ClosedReason | null;
  reason: string | null; messageId: string | null; detail: Record<string, unknown>; createdAt: Date;
};

export async function recordReplyEvent(
  db: Queryable,
  thread: Pick<ReplyThread, "id" | "mail_account_id" | "state" | "closed_reason">,
  event: { kind: ReplyEventKind; from: ReplyState | null; reason?: string | null; messageId?: string | null; detail?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    "insert into reply_events (mail_account_id, reply_thread_id, kind, from_state, to_state, closed_reason, reason, message_id, detail) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [thread.mail_account_id, thread.id, event.kind, event.from, thread.state, thread.closed_reason, event.reason ?? null, event.messageId ?? null, JSON.stringify(event.detail ?? {})],
  );
}

/** Oldest first. The newest 200 are enough for any conversation a person can follow. */
export async function listReplyEvents(db: Queryable, accountId: string, threadRowId: string): Promise<ReplyHistoryEvent[]> {
  const rows = await db.query("select * from (select * from reply_events where mail_account_id = $1 and reply_thread_id = $2 order by id desc limit 200) e order by id", [accountId, threadRowId]);
  return rows.map((row) => ({
    id: String(row.id), kind: row.kind, fromState: row.from_state, toState: row.to_state, closedReason: row.closed_reason,
    reason: row.reason, messageId: row.message_id, detail: row.detail, createdAt: row.created_at,
  }));
}

/** By the tracker's own id or by the mailbox's conversation id, so any screen can link to it. */
export async function findReplyThread(db: Queryable, accountId: string, idOrThreadId: string): Promise<ReplyThread | null> {
  return (await db.query<ReplyThread>("select * from reply_threads where mail_account_id = $1 and (id = $2 or thread_id = $2) order by (id = $2) desc limit 1", [accountId, idOrThreadId]))[0] ?? null;
}
