import { draftEdits } from "@app/core";
import {
  aiDraftRow, DRAFT_JOBS, draftCandidates, enqueue, ensureTick, getAccount, getDraftCleanup, KEEP_DAYS, recordDraft, requestDraftRemoval, writtenDraft, type AiDraftRow, type Db, type Job,
} from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Finds unsent drafts this app wrote and deletes the ones the user asked
 * for. A draft is compared with what the app wrote when it is listed, and
 * once more right before it is deleted. Any difference: it is left alone.
 */
const text = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

async function scan(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId, thenDelete } = job.payload as { accountId: string; thenDelete?: boolean };
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return;
  const settings = await getDraftCleanup(db, accountId);
  try {
    const provider = engine.providerFor(account);
    for (const [index, candidate] of (await draftCandidates(db, accountId, settings.days)).entries()) {
      if (index % 20 === 0) await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);
      const draft = await provider.getDraft(candidate.draft_id);
      if (!draft) {
        await recordDraft(db, accountId, candidate, "gone", null); // sent, or deleted by the user
        continue;
      }
      const edits = draftEdits({ to: [candidate.to_address], cc: [], subject: candidate.subject, body: candidate.body }, draft);
      await recordDraft(db, accountId, candidate, edits ? "edited" : "old", edits);
    }
  } catch (error) {
    if (job.attempts < job.max_attempts) throw error;
    await db.query("update draft_cleanup_settings set scan_requested_at = null, scan_error = $2 where mail_account_id = $1", [accountId, text(error)]);
    return;
  }
  await db.query("update draft_cleanup_settings set scan_requested_at = null, scan_error = null, last_scan_at = now() where mail_account_id = $1", [accountId]);
  if (thenDelete && (await getDraftCleanup(db, accountId)).enabled) await requestDraftRemoval(db, accountId, "all", "schedule");
}

/** Once a day, when the user turned the schedule on. */
export async function scanWhenDue(db: Db, accountId: string, now: Date): Promise<void> {
  const settings = await getDraftCleanup(db, accountId);
  if (!settings.enabled) return;
  await enqueue(db, { type: DRAFT_JOBS.scan, key: `${DRAFT_JOBS.scan}:${accountId}:day:${now.toISOString().slice(0, 10)}`, payload: { accountId, thenDelete: true }, maxAttempts: 3 });
}

async function remove(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const row = await aiDraftRow(db, (job.payload as { aiDraftId: string }).aiDraftId);
  if (!row || row.status !== "deleting") return;
  const settle = (status: string, note: string | null) => db.query("update ai_drafts set status = $2, note = $3, kept_body = null, kept_to = null, kept_cc = null, kept_until = null, checked_at = now() where id = $1", [row.id, status, note]);
  const account = await getAccount(db, row.mail_account_id);
  if (!account || account.status !== "active") return void (await settle("failed", "The mailbox is not connected."));
  try {
    const sending = await db.query("select 1 from mailbox_batches where mail_account_id = $1 and draft_id = $2 and kind = 'send_draft' and status in ('queued', 'sending')", [account.id, row.draft_id]);
    if (sending.length > 0) return void (await settle("failed", "It is about to be sent, so it was left alone."));
    const provider = engine.providerFor(account);
    const draft = await provider.getDraft(row.draft_id);
    if (!draft) {
      // Its text was saved, so an earlier attempt of this job deleted it. Otherwise the user did, or it was sent.
      return row.kept_body === null ? void (await settle("gone", null)) : await deleted(db, row);
    }
    const written = await writtenDraft(db, row);
    const edits = written ? draftEdits(written, draft) : "What the app wrote is no longer on record";
    if (edits) return void (await settle("edited", edits));
    // Keep the text first: once the draft is gone it cannot be read again.
    await db.query(
      "update ai_drafts set kept_body = $2, kept_to = $3, kept_cc = $4, subject = $5, in_reply_to = $6, kept_until = now() + make_interval(days => $7) where id = $1",
      [row.id, draft.body, draft.to, draft.cc, draft.subject, draft.inReplyToMessageId, KEEP_DAYS],
    );
    await provider.deleteDraft(row.draft_id);
    await deleted(db, row);
  } catch (error) {
    if (job.attempts < job.max_attempts) throw error;
    // The kept text stays: if the draft did go, this is the only copy, and trying again settles it.
    await db.query("update ai_drafts set status = 'failed', note = $2 where id = $1", [row.id, `Could not delete it: ${text(error)}`]);
  }
}

async function deleted(db: Db, row: AiDraftRow): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("update ai_drafts set status = 'deleted', note = null, deleted_at = now() where id = $1", [row.id]);
    // The Replies screen must not go on offering a follow-up draft that is gone.
    if (row.source === "follow_up") await tx.query("update reply_followups set status = 'undone', body = null, undone_at = now() where id = $1 and status in ('drafted', 'superseded')", [row.source_id]);
  });
  await ensureTick(db, row.mail_account_id); // the kept text must be removed on time
}

registerHandler(DRAFT_JOBS.scan, scan);
registerHandler(DRAFT_JOBS.remove, remove);
