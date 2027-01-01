import { randomUUID } from "node:crypto";
import { isValidEmail } from "@app/core";
import type { Inverse } from "@app/mail";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import {
  normalizeNeverTrackEntry, transition,
  type ClosedReason, type ReplyEvent, type ReplyState, type Urgency,
} from "./reply-logic";
import { recordReplyEvent } from "./reply-history";
import { requestLabelSync } from "./status-labels";

export type ReplyThread = {
  id: string;
  mail_account_id: string;
  thread_id: string;
  state: ReplyState;
  closed_reason: ClosedReason | null;
  contact_email: string;
  contact_name: string | null;
  subject: string;
  reason: string | null;
  urgency: Urgency;
  since: Date;
  snoozed_until: Date | null;
  last_message_id: string;
  last_message_at: Date;
  last_inbound_message_id: string | null;
  last_outbound_message_id: string | null;
  updated_at: Date;
};

export type FollowUpStatus = "queued" | "drafting" | "drafted" | "failed" | "undo_requested" | "undone" | "superseded";
export type ReplyFollowUp = {
  id: string;
  mail_account_id: string;
  reply_thread_id: string;
  status: FollowUpStatus;
  body: string | null;
  draft_id: string | null;
  inverse: Inverse | null;
  error: string | null;
  created_at: Date;
  drafted_at: Date | null;
  undone_at: Date | null;
};

export type ReplySettings = { overdueDays: number; neverTrack: string[] };
export const DEFAULT_REPLY_SETTINGS: ReplySettings = { overdueDays: 3, neverTrack: [] };

export const REPLY_JOBS = { classify: "reply-classify", followUp: "reply-followup", followUpUndo: "reply-followup-undo" } as const;

export async function getReplySettings(db: Queryable, accountId: string): Promise<ReplySettings> {
  const row = (await db.query("select overdue_days, never_track from reply_settings where mail_account_id = $1", [accountId]))[0];
  return row ? { overdueDays: row.overdue_days, neverTrack: row.never_track } : DEFAULT_REPLY_SETTINGS;
}

export async function saveReplySettings(db: Queryable, accountId: string, settings: ReplySettings): Promise<ReplySettings> {
  const neverTrack = [...new Set(settings.neverTrack.map(normalizeNeverTrackEntry).filter((entry): entry is string => entry !== null))].sort();
  const overdueDays = Math.min(60, Math.max(1, Math.round(settings.overdueDays)));
  await db.query(
    `insert into reply_settings (mail_account_id, overdue_days, never_track) values ($1, $2, $3)
     on conflict (mail_account_id) do update set overdue_days = excluded.overdue_days, never_track = excluded.never_track, updated_at = now()`,
    [accountId, overdueDays, neverTrack],
  );
  return { overdueDays, neverTrack };
}

export async function getReplyThread(db: Queryable, accountId: string, threadId: string): Promise<ReplyThread | null> {
  return (await db.query<ReplyThread>("select * from reply_threads where mail_account_id = $1 and thread_id = $2", [accountId, threadId]))[0] ?? null;
}

export async function getReplyThreadById(db: Queryable, accountId: string, id: string): Promise<ReplyThread | null> {
  return (await db.query<ReplyThread>("select * from reply_threads where mail_account_id = $1 and id = $2", [accountId, id]))[0] ?? null;
}

export type ReplyMessageInput = {
  accountId: string;
  threadId: string;
  messageId: string;
  messageAt: Date;
  direction: "inbound" | "outbound";
  contact: { email: string; name?: string | null };
  subject: string;
  event: ReplyEvent;
  /** Set when a retry judges a message that was recorded earlier as "not classified". */
  rejudge?: boolean;
};

/**
 * Apply one message to its thread's tracker. Idempotent: the same message
 * applied twice changes nothing, and an older message never overrides a newer one.
 */
export async function applyReplyMessage(db: Db, input: ReplyMessageInput): Promise<{ applied: boolean; thread: ReplyThread | null }> {
  return db.tx(async (tx) => {
    // Serialise work on one thread, including the first message, when no row exists to lock yet.
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`reply:${input.accountId}:${input.threadId}`]);
    const current = await getReplyThread(tx, input.accountId, input.threadId);
    if (input.rejudge) {
      if (!current || current.state !== "unclassified" || current.last_inbound_message_id !== input.messageId) return { applied: false, thread: current };
    } else if (current && (current.last_message_id === input.messageId || current.last_message_at > input.messageAt)) {
      return { applied: false, thread: current };
    }

    const { next } = transition(current ? { state: current.state, closedReason: current.closed_reason, since: current.since } : null, input.event);
    const inbound = input.direction === "inbound";
    const email = input.contact.email.toLowerCase();
    /** The history entry and the mailbox label belong to the same transaction as the change. */
    const changed = async (thread: ReplyThread) => {
      const kind = input.rejudge ? "rechecked" : inbound ? "message_in" : "message_out";
      await recordReplyEvent(tx, thread, { kind, from: current?.state ?? null, reason: eventReason(input.event, next?.reason ?? null), messageId: input.messageId });
      if (next) await requestLabelSync(tx, input.accountId, thread.id);
    };

    if (!current) {
      if (!next) return { applied: false, thread: null };
      const rows = await tx.query<ReplyThread>(
        `insert into reply_threads (id, mail_account_id, thread_id, state, closed_reason, contact_email, contact_name, subject, reason, urgency, since,
           last_message_id, last_message_at, last_inbound_message_id, last_outbound_message_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
        [
          `rt_${randomUUID()}`, input.accountId, input.threadId, next.state, next.closedReason, email, input.contact.name ?? null, input.subject,
          next.reason, next.urgency ?? "normal", next.since, input.messageId, input.messageAt, inbound ? input.messageId : null, inbound ? null : input.messageId,
        ],
      );
      await changed(rows[0]!);
      return { applied: true, thread: rows[0] ?? null };
    }

    const rows = await tx.query<ReplyThread>(
      `update reply_threads set
         state = coalesce($2, state),
         closed_reason = case when $2::text is null then closed_reason else $3 end,
         since = coalesce($4, since),
         reason = coalesce($5, reason),
         urgency = coalesce($6, urgency),
         snoozed_until = case when $7 then null else snoozed_until end,
         contact_name = case when not $13 then contact_name when contact_email = $8 then coalesce($9, contact_name) else $9 end,
         contact_email = case when $13 then $8 else contact_email end,
         last_message_id = $10, last_message_at = $11,
         last_inbound_message_id = case when $12 then $10 else last_inbound_message_id end,
         last_outbound_message_id = case when $12 then last_outbound_message_id else $10 end,
         updated_at = now()
       where id = $1 returning *`,
      [
        current.id, next?.state ?? null, next?.closedReason ?? null, next?.since ?? null, next?.reason ?? null, next?.urgency ?? null,
        next?.clearSnooze ?? false, email, input.contact.name ?? null, input.messageId, input.messageAt, inbound, next !== null,
      ],
    );
    // A draft the user has since sent (or written over) is no longer something to undo.
    if (!inbound) await tx.query("update reply_followups set status = 'superseded' where reply_thread_id = $1 and status = 'drafted'", [current.id]);
    // Bulk mail on a finished conversation changes nothing and explains nothing.
    if (next || current.state !== "closed") await changed(rows[0]!);
    return { applied: true, thread: rows[0] ?? null };
  });
}

/** Why the conversation is where it is after this message, for its history. */
function eventReason(event: ReplyEvent, reason: string | null): string | null {
  if (reason) return reason;
  if (event.kind === "inbound_unjudged") return "The email could not be checked by the AI";
  if (event.kind === "inbound_skipped") return event.reason;
  return null;
}

export type ReplyListItem = ReplyThread & { /** A rule wrote an answer, which is in Drafts unless it was sent or deleted there. */ has_draft: boolean; followup: Pick<ReplyFollowUp, "id" | "status" | "body" | "error" | "created_at"> | null };

/** Every thread that is open: needs a reply, is waiting on someone, or could not be classified. */
export async function listOpenReplyThreads(db: Queryable, accountId: string, limit = 500): Promise<ReplyListItem[]> {
  const rows = await db.query(
    `select t.*, f.id as f_id, f.status as f_status, f.body as f_body, f.error as f_error, f.created_at as f_created_at,
       exists (select 1 from decisions d join actions_log a on a.decision_id = d.id where d.mail_account_id = $1 and d.thread_id = t.thread_id and a.type = 'draft_reply' and a.status = 'applied' and a.applied_at >= t.since) as has_draft
     from reply_threads t
     left join lateral (
       select * from reply_followups where reply_thread_id = t.id and status not in ('undone','superseded') and created_at >= t.since order by created_at desc limit 1
     ) f on true
     where t.mail_account_id = $1 and t.state <> 'closed'
     order by t.since asc limit $2`,
    [accountId, limit],
  );
  return rows.map(({ f_id, f_status, f_body, f_error, f_created_at, ...thread }) => ({
    ...(thread as ReplyThread & { has_draft: boolean }),
    followup: f_id ? { id: f_id, status: f_status, body: f_body, error: f_error, created_at: f_created_at } : null,
  }));
}

/** Mark done or not needed. With `neverTrackSender`, also stop tracking that address from now on. */
export async function closeReplyThread(
  db: Db, accountId: string, id: string, how: "done" | "not_needed", opts: { neverTrackSender?: boolean } = {},
): Promise<ReplyThread | null> {
  return db.tx(async (tx) => {
    const current = (await tx.query<ReplyThread>("select * from reply_threads where mail_account_id = $1 and id = $2 for update", [accountId, id]))[0];
    if (!current) return null;
    const { next } = transition({ state: current.state, closedReason: current.closed_reason, since: current.since }, { kind: how === "done" ? "user_done" : "user_not_needed" });
    if (!next) return null;
    const rows = await tx.query<ReplyThread>(
      "update reply_threads set state = $2, closed_reason = $3, snoozed_until = null, updated_at = now() where id = $1 returning *",
      [id, next.state, next.closedReason],
    );
    await recordReplyEvent(tx, rows[0]!, { kind: "user_closed", from: current.state, reason: how === "done" ? "You marked it done" : "You marked it as not needed", detail: opts.neverTrackSender ? { neverTrackSender: true } : {} });
    await requestLabelSync(tx, accountId, id);
    if (opts.neverTrackSender) {
      const settings = await getReplySettings(tx, accountId);
      await saveReplySettings(tx, accountId, { ...settings, neverTrack: [...settings.neverTrack, current.contact_email] });
    }
    return rows[0] ?? null;
  });
}

/** Put back a thread the user closed by hand (the Undo on "Mark done"). */
export async function reopenReplyThread(db: Db, accountId: string, id: string, state: "needs_reply" | "waiting" | "unclassified"): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query<ReplyThread>(
      `update reply_threads set state = $3, closed_reason = null, updated_at = now()
       where mail_account_id = $1 and id = $2 and state = 'closed' and closed_reason in ('done','not_needed') returning *`,
      [accountId, id, state],
    );
    if (!rows[0]) return false;
    await recordReplyEvent(tx, rows[0], { kind: "user_reopened", from: "closed", reason: "You put it back on the list" });
    await requestLabelSync(tx, accountId, id);
    return true;
  });
}

/** Hide a thread until a time. It returns by itself: lists compare `snoozed_until` with the clock. Null wakes it now. */
export async function snoozeReplyThread(db: Db, accountId: string, id: string, until: Date | null): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query<ReplyThread>(
      "update reply_threads set snoozed_until = $3, updated_at = now() where mail_account_id = $1 and id = $2 and state <> 'closed' returning *",
      [accountId, id, until],
    );
    if (!rows[0]) return false;
    await recordReplyEvent(tx, rows[0], { kind: until ? "snoozed" : "woken", from: rows[0].state, reason: until ? "You snoozed it" : "You ended the snooze", detail: until ? { until: until.toISOString() } : {} });
    return true;
  });
}

/** Ask the worker to classify again a thread whose model call failed. */
export async function requestReplyRecheck(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const thread = await getReplyThreadById(tx, accountId, id);
    if (!thread || thread.state !== "unclassified" || !thread.last_inbound_message_id) return false;
    await enqueueReplyClassify(tx, accountId, thread.thread_id, thread.last_inbound_message_id, randomUUID());
    return true;
  });
}

export function enqueueReplyClassify(db: Queryable, accountId: string, threadId: string, messageId: string, nonce = "auto"): Promise<boolean> {
  return enqueue(db, { type: REPLY_JOBS.classify, key: `${REPLY_JOBS.classify}:${accountId}:${messageId}:${nonce}`, payload: { accountId, threadId, messageId } });
}

export type FollowUpRequest = { ok: true; id: string } | { ok: false; error: string };

/**
 * Queue a follow-up draft for a thread that is waiting on the other person,
 * whoever started the conversation. The worker writes it and addresses it to
 * the thread's tracked contact; nothing is sent.
 */
export async function requestFollowUp(db: Db, accountId: string, threadRowId: string): Promise<FollowUpRequest> {
  return db.tx(async (tx) => {
    const thread = (await tx.query<ReplyThread>("select * from reply_threads where mail_account_id = $1 and id = $2 for update", [accountId, threadRowId]))[0];
    if (!thread) return { ok: false, error: "That conversation was not found." };
    if (thread.state !== "waiting") return { ok: false, error: "A follow-up only makes sense while you are waiting on them." };
    // A conversation the user started has no email from the other person yet. That is fine: the draft is addressed to the tracked contact.
    if (!thread.last_outbound_message_id) return { ok: false, error: "A follow-up draft needs an email you sent in this conversation." };
    if (!isValidEmail(thread.contact_email)) return { ok: false, error: "This conversation has no usable address to write to." };
    const active = await tx.query("select 1 from reply_followups where reply_thread_id = $1 and status in ('queued','drafting','drafted','undo_requested')", [thread.id]);
    if (active.length > 0) return { ok: false, error: "There is already a follow-up draft for this conversation." };
    const id = `fu_${randomUUID()}`;
    await tx.query("insert into reply_followups (id, mail_account_id, reply_thread_id) values ($1, $2, $3)", [id, accountId, thread.id]);
    await enqueue(tx, { type: REPLY_JOBS.followUp, key: `${REPLY_JOBS.followUp}:${id}`, payload: { followUpId: id } });
    return { ok: true, id };
  });
}

/** Ask the worker to delete a follow-up draft. Only the worker touches the mailbox. */
export async function requestFollowUpUndo(db: Db, accountId: string, followUpId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "update reply_followups set status = 'undo_requested' where id = $1 and mail_account_id = $2 and status = 'drafted' and inverse is not null returning id",
      [followUpId, accountId],
    );
    if (rows.length === 0) return false;
    await enqueue(tx, { type: REPLY_JOBS.followUpUndo, key: `${REPLY_JOBS.followUpUndo}:${followUpId}`, payload: { followUpId } });
    return true;
  });
}

/** Remove a failed follow-up so the user can try again. */
export async function dismissFollowUp(db: Queryable, accountId: string, followUpId: string): Promise<boolean> {
  return (await db.query("delete from reply_followups where id = $1 and mail_account_id = $2 and status = 'failed' returning id", [followUpId, accountId])).length > 0;
}

export async function getFollowUp(db: Queryable, id: string): Promise<ReplyFollowUp | null> {
  return (await db.query<ReplyFollowUp>("select * from reply_followups where id = $1", [id]))[0] ?? null;
}
