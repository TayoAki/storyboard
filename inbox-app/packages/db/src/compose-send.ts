import { draftSaveInFlight, joinTx, Refused } from "./compose";
import type { Db, Queryable } from "./db";
import { cancelSendDraft, MAX_SEND_DELAY_MS, requestSendDraft, type DraftSendStatus } from "./mailbox";

/**
 * Sending mail a person wrote, and the outbox.
 *
 * Every send goes through `requestSendDraft`, so the worker attempts it at
 * most once. What this file adds: a record of who each send was for (so the
 * outbox can show it without reading the mailbox), rescheduling, and settling
 * a send whose outcome is unknown. Such a send is never sent again unless the
 * person says it did not go out, and then exactly once.
 */

export type SendSummary = { to: string[]; cc: string[]; subject: string };
export type SendMode = "now" | "later" | "resend";
export type SendResolution = "sent" | "not_sent_resend" | "not_sent_keep";
export const SEND_RESOLUTIONS: readonly SendResolution[] = ["sent", "not_sent_resend", "not_sent_keep"];

export type OutboxItem = DraftSendStatus & SendSummary & {
  mode: SendMode;
  /** For a resend: the interrupted send it replaces. */
  resendOf: string | null;
  /** For a send whose outcome was unknown: what the person told us. Null while it still needs an answer. */
  resolution: SendResolution | null;
  resolvedAt: Date | null;
  /** The one new send queued after the person said this one had not gone out. */
  resentAs: string | null;
};

export type ComposedSendResult = { ok: true; sendId: string; sendAfter: Date | null } | { ok: false; code: "saving" | "refused" | "invalid" | "unsettled"; error: string };

const clip = (list: string[]) => list.slice(0, 50).map((address) => String(address).slice(0, 254).toLowerCase());

async function record(tx: Queryable, accountId: string, sendId: string, draftId: string, summary: SendSummary, mode: SendMode, resendOf: string | null, archiveThread: string | null = null) {
  await tx.query(
    `insert into compose_sends (send_id, mail_account_id, draft_id, to_addresses, cc_addresses, subject, mode, resend_of, archive_thread) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [sendId, accountId, draftId, clip(summary.to), clip(summary.cc), summary.subject.slice(0, 1000), mode, resendOf, archiveThread],
  );
}

/**
 * True when an earlier send of this draft was interrupted and the person has
 * not yet said it did not go out (no answer, or the answer was "it was sent").
 * Such a draft is not sent again from the composer.
 */
export async function draftMayHaveBeenSent(db: Queryable, accountId: string, draftId: string): Promise<boolean> {
  const rows = await db.query(
    `select 1 from mailbox_batches b left join compose_sends s on s.send_id = b.id
     where b.mail_account_id = $1 and b.kind = 'send_draft' and b.draft_id = $2 and b.status = 'unknown' and (s.resolution is null or s.resolution = 'sent') limit 1`,
    [accountId, draftId],
  );
  return rows.length > 0;
}

/**
 * Queue sending a saved draft. `sendAfter` is the undo window or the time
 * chosen with "Send later"; until then `cancelSendDraft` stops it.
 *
 * Refused as "saving" while a save of the draft is still running, because the
 * mailbox would not hold the latest text yet. Refused when the draft already
 * has a send queued, in flight or done.
 */
export async function requestComposedSend(
  db: Db,
  input: { accountId: string; draftId: string; sendAfter?: Date; mode: SendMode; summary: SendSummary; /** Archive this conversation once the email has gone. */ archiveThread?: string | null },
): Promise<ComposedSendResult> {
  const { accountId, draftId, sendAfter } = input;
  if (sendAfter && Number.isNaN(sendAfter.getTime())) return { ok: false, code: "invalid", error: "That is not a time." };
  return db.tx(async (tx) => {
    if (await draftSaveInFlight(tx, accountId, draftId)) return { ok: false as const, code: "saving" as const, error: "The draft is still being saved. Try again in a moment." };
    if (await draftMayHaveBeenSent(tx, accountId, draftId)) return { ok: false as const, code: "unsettled" as const, error: "This email may already have been sent. Answer for it in the outbox first." };
    const request = await requestSendDraft(joinTx(tx), { accountId, draftId, sendAfter });
    if (!request.ok) return { ok: false as const, code: "refused" as const, error: request.error };
    await record(tx, accountId, request.sendId, draftId, input.summary, input.mode, null, input.archiveThread ?? null);
    return { ok: true as const, sendId: request.sendId, sendAfter: sendAfter ?? null };
  });
}

/**
 * Move a send that is still waiting to another time. The waiting send is
 * cancelled and a new one queued in one step: if it has already started,
 * nothing changes and the answer is a refusal.
 */
export async function rescheduleSend(db: Db, input: { accountId: string; sendId: string; sendAfter: Date }): Promise<ComposedSendResult> {
  const { accountId, sendId, sendAfter } = input;
  const ahead = sendAfter.getTime() - Date.now();
  if (Number.isNaN(ahead) || ahead <= 0) return { ok: false, code: "invalid", error: "Choose a time that has not passed yet." };
  if (ahead > MAX_SEND_DELAY_MS) return { ok: false, code: "invalid", error: "A send can be delayed by at most 24 hours." };
  try {
    return await db.tx(async (tx) => {
      if (!(await cancelSendDraft(tx, { accountId, sendId }))) throw new Refused("refused", "This email is no longer waiting to be sent.");
      const [old] = await tx.query("select b.draft_id, s.to_addresses, s.cc_addresses, s.subject, s.archive_thread from mailbox_batches b left join compose_sends s on s.send_id = b.id where b.id = $1", [sendId]);
      const request = await requestSendDraft(joinTx(tx), { accountId, draftId: old.draft_id, sendAfter });
      if (!request.ok) throw new Refused("refused", request.error);
      await record(tx, accountId, request.sendId, old.draft_id, { to: old.to_addresses ?? [], cc: old.cc_addresses ?? [], subject: old.subject ?? "" }, "later", null, old.archive_thread);
      return { ok: true as const, sendId: request.sendId, sendAfter };
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: "refused", error: error.message };
    throw error;
  }
}

export type ResolveResult = { ok: true; resolution: SendResolution; resentAs: string | null } | { ok: false; error: string };

/**
 * Settle a send whose outcome is unknown (the worker was interrupted while
 * handing it to the mail provider). The app never sends it again by itself.
 * The person looks in their Sent folder and answers:
 *
 *   sent             it went out. Nothing more happens.
 *   not_sent_keep    it did not go out; leave the draft alone.
 *   not_sent_resend  it did not go out; send it now.
 *
 * An answer can be given once. `not_sent_resend` queues one new send, tied to
 * this one by a unique index, so pressing twice (or in two tabs) cannot queue
 * a second. If the draft is gone because the email did go out after all, the
 * new send fails with "not found" and nothing is sent.
 */
export async function resolveUnknownSend(db: Db, input: { accountId: string; sendId: string; outcome: SendResolution }): Promise<ResolveResult> {
  const { accountId, sendId, outcome } = input;
  if (!SEND_RESOLUTIONS.includes(outcome)) return { ok: false, error: "Choose one of the answers." };
  try {
    return await db.tx(async (tx) => {
      const [send] = await tx.query<{ draft_id: string }>(
        "select draft_id from mailbox_batches where id = $1 and mail_account_id = $2 and kind = 'send_draft' and status = 'unknown' for update",
        [sendId, accountId],
      );
      if (!send) throw new Refused("refused", "That email is not waiting for an answer.");
      const settled = await tx.query(
        `insert into compose_sends (send_id, mail_account_id, draft_id, resolution, resolved_at) values ($1, $2, $3, $4, now())
         on conflict (send_id) do update set resolution = excluded.resolution, resolved_at = now() where compose_sends.resolution is null returning send_id`,
        [sendId, accountId, send.draft_id, outcome],
      );
      if (settled.length === 0) throw new Refused("refused", "You have already answered for this email.");
      if (outcome !== "not_sent_resend") return { ok: true as const, resolution: outcome, resentAs: null };

      const request = await requestSendDraft(joinTx(tx), { accountId, draftId: send.draft_id });
      if (!request.ok) throw new Refused("refused", request.error);
      const [old] = await tx.query("select to_addresses, cc_addresses, subject, archive_thread from compose_sends where send_id = $1", [sendId]);
      await record(tx, accountId, request.sendId, send.draft_id, { to: old.to_addresses, cc: old.cc_addresses, subject: old.subject }, "resend", sendId, old.archive_thread);
      return { ok: true as const, resolution: outcome, resentAs: request.sendId };
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.message };
    throw error;
  }
}

const OUTBOX_SELECT = `select b.id, b.draft_id, b.status, b.send_after, b.result, b.error, b.created_at, b.finished_at,
    s.to_addresses, s.cc_addresses, s.subject, s.mode, s.resend_of, s.resolution, s.resolved_at,
    (select r.send_id from compose_sends r where r.resend_of = b.id) as resent_as
  from mailbox_batches b left join compose_sends s on s.send_id = b.id`;

const toItem = (row: any): OutboxItem => ({
  id: row.id, draftId: row.draft_id, status: row.status, sendAfter: row.send_after, messageId: row.result?.messageId ?? null,
  error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
  to: row.to_addresses ?? [], cc: row.cc_addresses ?? [], subject: row.subject ?? "", mode: row.mode ?? "now",
  resendOf: row.resend_of ?? null, resolution: row.resolution ?? null, resolvedAt: row.resolved_at ?? null, resentAs: row.resent_as ?? null,
});

/** Every send of this account, newest first, with who it was for. Sends made outside the composer are listed too, without recipients. */
export async function listOutbox(db: Queryable, accountId: string, opts: { limit?: number; draftId?: string } = {}): Promise<OutboxItem[]> {
  const rows = await db.query(
    `${OUTBOX_SELECT} where b.mail_account_id = $1 and b.kind = 'send_draft' and ($2::text is null or b.draft_id = $2) order by b.created_at desc, b.id limit $3`,
    [accountId, opts.draftId ?? null, Math.max(1, Math.min(200, opts.limit ?? 100))],
  );
  return rows.map(toItem);
}

/** One send. Null when it is not this account's. */
export async function getOutboxItem(db: Queryable, accountId: string, sendId: string): Promise<OutboxItem | null> {
  const [row] = await db.query(`${OUTBOX_SELECT} where b.id = $1 and b.mail_account_id = $2 and b.kind = 'send_draft'`, [sendId, accountId]);
  return row ? toItem(row) : null;
}

/** Sends whose outcome is unknown and that nobody has answered for yet. */
export async function countSendsToCheck(db: Queryable, accountId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n from mailbox_batches b left join compose_sends s on s.send_id = b.id
     where b.mail_account_id = $1 and b.kind = 'send_draft' and b.status = 'unknown' and s.resolution is null`,
    [accountId],
  );
  return row?.n ?? 0;
}
