import { randomUUID } from "node:crypto";
import type { DraftText } from "@app/core";
import type { Db, Queryable } from "./db";
import { requestSaveDraft } from "./mailbox";
import { ensureTick } from "./notify/settings";
import { enqueue } from "./queue";

/**
 * Old AI drafts: unsent drafts this app wrote. The worker looks at the
 * mailbox and deletes (apps/worker/src/features/draft-cleanup.ts). A draft
 * the user changed in any way is never deleted. Deleting is final in the
 * mailbox, so the text is kept here for 30 days and can be put back as a new draft.
 */
export const DRAFT_JOBS = { scan: "draft-scan", remove: "draft-remove" } as const;
export const KEEP_DAYS = 30;

export type DraftCleanupSettings = { enabled: boolean; days: number; lastScanAt: Date | null; scanning: boolean; scanError: string | null };

export async function getDraftCleanup(db: Queryable, accountId: string): Promise<DraftCleanupSettings> {
  const [row] = await db.query("select * from draft_cleanup_settings where mail_account_id = $1", [accountId]);
  return row
    ? { enabled: row.enabled, days: row.days, lastScanAt: row.last_scan_at, scanning: row.scan_requested_at !== null, scanError: row.scan_error }
    : { enabled: false, days: 14, lastScanAt: null, scanning: false, scanError: null };
}

export async function saveDraftCleanup(db: Queryable, accountId: string, next: { enabled: boolean; days: number }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Number.isInteger(next.days) || next.days < 1 || next.days > 365) return { ok: false, error: "Enter a whole number of days from 1 to 365." };
  await db.query(
    `insert into draft_cleanup_settings (mail_account_id, enabled, days) values ($1,$2,$3)
     on conflict (mail_account_id) do update set enabled = excluded.enabled, days = excluded.days, updated_at = now()`,
    [accountId, next.enabled, next.days],
  );
  await ensureTick(db, accountId);
  return { ok: true };
}

/** Ask the worker to look for old drafts. Nothing is deleted by looking. One look at a time. */
export async function requestDraftScan(db: Db, accountId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `insert into draft_cleanup_settings (mail_account_id, scan_requested_at) values ($1, now())
       on conflict (mail_account_id) do update set scan_requested_at = now(), scan_error = null
         where draft_cleanup_settings.scan_requested_at is null or draft_cleanup_settings.scan_requested_at < now() - interval '10 minutes' returning 1`,
      [accountId],
    );
    if (rows.length === 0) return false;
    return enqueue(tx, { type: DRAFT_JOBS.scan, key: `${DRAFT_JOBS.scan}:${accountId}:${randomUUID()}`, payload: { accountId }, maxAttempts: 3 });
  });
}

export type DraftCandidate = { source: "rule" | "follow_up"; source_id: string; draft_id: string; thread_id: string; to_address: string; subject: string; body: string; written_at: Date };
/** Drafts on record as made by this app at least `days` ago, except those already sent, deleted or being deleted. */
export async function draftCandidates(db: Queryable, accountId: string, days: number, limit = 500): Promise<DraftCandidate[]> {
  return db.query<DraftCandidate>(
    `select * from (
       select 'rule' as source, a.id as source_id, a.result->>'draftId' as draft_id, d.thread_id, d.from_email as to_address, d.subject, a.params->>'body' as body, a.applied_at as written_at
       from actions_log a join decisions d on d.id = a.decision_id
       where d.mail_account_id = $1 and a.type = 'draft_reply' and a.status = 'applied' and a.result->>'draftId' is not null and a.params->>'body' is not null
       union all
       select 'follow_up', f.id, f.draft_id, t.thread_id, t.contact_email, t.subject, f.body, f.drafted_at
       from reply_followups f join reply_threads t on t.id = f.reply_thread_id
       where f.mail_account_id = $1 and f.status in ('drafted', 'superseded') and f.draft_id is not null and f.body is not null
     ) c
     where c.written_at < now() - make_interval(days => $2)
       and not exists (select 1 from ai_drafts x where x.mail_account_id = $1 and x.draft_id = c.draft_id and x.status in ('gone', 'deleted', 'deleting'))
     order by c.written_at limit $3`,
    [accountId, days, limit],
  );
}

export const recordDraft = (db: Queryable, accountId: string, draft: DraftCandidate, status: "old" | "edited" | "gone", note: string | null) =>
  db.query(
    `insert into ai_drafts (id, mail_account_id, source, source_id, draft_id, thread_id, to_address, subject, written_at, status, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     on conflict (mail_account_id, draft_id) do update set checked_at = now(), note = excluded.note,
       -- Missing, and its text was kept: a deletion that ended without an answer did work.
       status = case when excluded.status = 'gone' and ai_drafts.kept_body is not null then 'deleted' else excluded.status end,
       deleted_at = case when excluded.status = 'gone' and ai_drafts.kept_body is not null then now() end
       where ai_drafts.status not in ('deleted', 'deleting')`,
    [`ad_${randomUUID()}`, accountId, draft.source, draft.source_id, draft.draft_id, draft.thread_id, draft.to_address, draft.subject, draft.written_at, status, note],
  );

/** Ask the worker to delete drafts it found unchanged. Each one is compared again just before it goes. Returns how many were taken. */
export async function requestDraftRemoval(db: Db, accountId: string, ids: string[] | "all", by: "user" | "schedule" = "user"): Promise<number> {
  return db.tx(async (tx) => {
    const rows = await tx.query<{ id: string }>(
      `update ai_drafts x set status = 'deleting', deleted_by = $3, note = null
       where x.mail_account_id = $1 and x.status in ('old', 'failed') and ($2::text[] is null or x.id = any($2))
         and x.written_at < now() - make_interval(days => coalesce((select days from draft_cleanup_settings where mail_account_id = $1), 14)) returning id`,
      [accountId, ids === "all" ? null : ids, by],
    );
    for (const row of rows) await enqueue(tx, { type: DRAFT_JOBS.remove, key: `${DRAFT_JOBS.remove}:${row.id}:${randomUUID()}`, payload: { accountId, aiDraftId: row.id } });
    return rows.length;
  });
}

export type AiDraft = {
  id: string; source: "rule" | "follow_up"; draftId: string; threadId: string; to: string; subject: string; writtenAt: Date;
  status: "old" | "edited" | "deleting" | "deleted" | "failed"; note: string | null; checkedAt: Date;
  deletedAt: Date | null; deletedBy: string | null; keptUntil: Date | null;
  /** Only for a deleted draft whose text is still kept. */
  keptBody: string | null;
  restore: "none" | "working" | "done" | "failed";
};

export async function listAiDrafts(db: Queryable, accountId: string): Promise<AiDraft[]> {
  const rows = await db.query(
    `select x.*, b.status as restore_status from ai_drafts x left join mailbox_batches b on b.id = x.restore_batch_id
     where x.mail_account_id = $1 and (x.status = 'deleting' or (x.status = 'deleted' and x.kept_until > now())
       or (x.status in ('old', 'edited', 'failed') and x.written_at < now() - make_interval(days => coalesce((select days from draft_cleanup_settings where mail_account_id = $1), 14))))
     order by coalesce(x.deleted_at, x.written_at) desc limit 500`,
    [accountId],
  );
  return rows.map((row) => ({
    id: row.id, source: row.source, draftId: row.draft_id, threadId: row.thread_id, to: row.to_address, subject: row.subject, writtenAt: row.written_at, status: row.status, note: row.note,
    checkedAt: row.checked_at, deletedAt: row.deleted_at, deletedBy: row.deleted_by, keptUntil: row.kept_until, keptBody: row.status === "deleted" ? row.kept_body : null,
    restore: !row.restore_batch_id || !row.restore_status ? "none" : row.restore_status === "done" ? "done" : row.restore_status === "failed" ? "failed" : "working",
  }));
}

/** Put a deleted draft back as a new draft on the same conversation. Nothing is sent. */
export async function restoreDraft(db: Db, accountId: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select * from ai_drafts where id = $1 and mail_account_id = $2 and status = 'deleted' for update", [id, accountId]);
    if (!row) return { ok: false as const, error: "That draft was not found." };
    if (row.kept_body === null || row.kept_until <= new Date()) return { ok: false as const, error: `The text was kept for ${KEEP_DAYS} days and has been removed.` };
    if (row.restore_batch_id) {
      const [earlier] = await tx.query("select status from mailbox_batches where id = $1", [row.restore_batch_id]);
      if (earlier && earlier.status !== "failed") return { ok: false as const, error: "It has already been put back." };
    }
    const nested: Db = { query: tx.query, tx: (fn) => fn(tx), close: async () => {} };
    const saved = await requestSaveDraft(nested, {
      accountId, draft: { threadId: row.thread_id, ...(row.in_reply_to ? { inReplyToMessageId: row.in_reply_to } : {}), to: row.kept_to, cc: row.kept_cc ?? [], subject: row.subject, body: row.kept_body },
    });
    if (!saved.ok) return saved;
    await tx.query("update ai_drafts set restore_batch_id = $2 where id = $1", [id, saved.batchId]);
    return { ok: true as const };
  });
}

/** Remove kept texts whose 30 days are over. */
export const purgeKeptDrafts = (db: Queryable, accountId: string) =>
  db.query("update ai_drafts set kept_body = null, kept_to = null, kept_cc = null where mail_account_id = $1 and kept_until <= now() and kept_body is not null", [accountId]);

export type AiDraftRow = { id: string; mail_account_id: string; source: string; source_id: string; draft_id: string; status: string; kept_body: string | null };
export const aiDraftRow = async (db: Queryable, id: string) => (await db.query<AiDraftRow>("select * from ai_drafts where id = $1", [id]))[0] ?? null;

/** The text as the app wrote it, for the comparison just before deleting. Null when its record is gone. */
export async function writtenDraft(db: Queryable, row: AiDraftRow): Promise<DraftText | null> {
  const [found] =
    row.source === "rule"
      ? await db.query("select a.params->>'body' as body, d.subject, d.from_email as to_address from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 and d.mail_account_id = $2", [row.source_id, row.mail_account_id])
      : await db.query("select f.body, t.subject, t.contact_email as to_address from reply_followups f join reply_threads t on t.id = f.reply_thread_id where f.id = $1 and f.mail_account_id = $2", [row.source_id, row.mail_account_id]);
  return found?.body == null ? null : { to: [found.to_address], cc: [], subject: found.subject, body: found.body };
}
