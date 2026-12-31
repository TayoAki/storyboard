import { randomUUID } from "node:crypto";
import { CLEANUP_RUN_CAP, parseCleanupAction, type CleanupAction, type CleanupCriteria } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { CLEANUP_JOBS, CLEANUP_PREVIEW_MAX_AGE_MS, type CleanupRequest } from "./cleanup-scan";

/**
 * Inbox cleanup, part two: runs. A run changes exactly the conversations a
 * finished preview found (oldest first, up to CLEANUP_RUN_CAP), in batches
 * made through `requestMailboxOps`, and can be paused, cancelled and undone
 * as a whole. The web app calls the commands here; the worker does the work
 * (cleanup-engine.ts).
 */

export const queueCleanupJob = (tx: Queryable, type: string, payload: { accountId: string; runId: string; waits?: number }, runAt?: Date) =>
  enqueue(tx, { type, key: `${type}:${payload.runId}:${randomUUID()}`, payload, runAt });

/**
 * Start a run from a preview. `expectedCount` is the number the person was
 * shown and confirmed: when it is not what the run would act on, nothing
 * starts. One run per preview, and one unfinished run per account.
 */
export async function requestCleanupRun(
  db: Db,
  input: { accountId: string; scanId: string; action: unknown; expectedCount: number; cap?: number },
): Promise<CleanupRequest<{ runId: string; total: number }>> {
  const action = parseCleanupAction(input.action);
  if (!action.ok) return action;
  const cap = Math.max(1, Math.min(CLEANUP_RUN_CAP, input.cap ?? CLEANUP_RUN_CAP));
  return db.tx(async (tx) => {
    const fail = (error: string) => ({ ok: false as const, error });
    const [scan] = await tx.query("select * from cleanup_scans where id = $1 and mail_account_id = $2 for update", [input.scanId, input.accountId]);
    if (!scan) return fail("That preview was not found.");
    if (scan.status !== "done") return fail("The preview has not finished. Run it to the end first.");
    if (Date.now() - new Date(scan.finished_at ?? scan.created_at).getTime() >= CLEANUP_PREVIEW_MAX_AGE_MS) return fail("This preview is more than a day old. Preview again first.");
    if ((await tx.query("select 1 from cleanup_runs where scan_id = $1", [scan.id])).length > 0) return fail("This preview was already used. Preview again first.");
    const total = Math.min(scan.matched, cap);
    if (total === 0) return fail("The preview found nothing to clean up.");
    if (input.expectedCount !== total) return fail(`The preview now covers ${total.toLocaleString("en-US")} conversations, not ${Number(input.expectedCount).toLocaleString("en-US")}. Look at it again before running.`);
    // One at a time per account, also when two previews are confirmed in the same moment.
    await tx.query("select pg_advisory_xact_lock(hashtext('cleanup-run:' || $1))", [input.accountId]);
    const busy = await tx.query("select 1 from cleanup_runs where mail_account_id = $1 and status in ('queued', 'running', 'paused', 'undoing')", [input.accountId]);
    if (busy.length > 0) return fail("Another cleanup is still in progress. Let it finish, or cancel it, first.");

    const runId = `cr_${randomUUID()}`;
    const [preset] = scan.preset_id ? await tx.query("select name from cleanup_presets where id = $1", [scan.preset_id]) : [];
    await tx.query(
      "insert into cleanup_runs (id, mail_account_id, scan_id, preset_id, preset_name, criteria, action, previewed, total) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [runId, input.accountId, scan.id, scan.preset_id, preset?.name ?? null, JSON.stringify(scan.criteria), JSON.stringify(action.value), scan.matched, total],
    );
    await fillCleanupRunItems(tx, runId, scan.id, total);
    await queueCleanupJob(tx, CLEANUP_JOBS.run, { accountId: input.accountId, runId });
    return { ok: true as const, runId, total };
  });
}

/** Copy the first `total` matches of a preview, oldest first, into a run. */
export const fillCleanupRunItems = (tx: Queryable, runId: string, scanId: string, total: number) =>
  tx.query(
    `insert into cleanup_run_items (run_id, position, thread_id, sender, subject)
     select $1, row_number() over (order by last_activity_at, thread_id) - 1, thread_id, sender, subject
     from cleanup_scan_matches where scan_id = $2 order by last_activity_at, thread_id limit $3`,
    [runId, scanId, total],
  );

/** Ask a run to stop after the batch it is on. It can be resumed. True when the run was queued or running. */
export async function pauseCleanupRun(db: Queryable, input: { accountId: string; runId: string }): Promise<boolean> {
  const rows = await db.query("update cleanup_runs set pause_requested = true where id = $1 and mail_account_id = $2 and status in ('queued', 'running') returning id", [input.runId, input.accountId]);
  return rows.length > 0;
}

/** How the note of a run that had to stop by itself starts. */
export const STALLED = "Paused by itself:";

/** Continue a paused run. */
export async function resumeCleanupRun(db: Db, input: { accountId: string; runId: string }): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query("update cleanup_runs set status = 'queued', pause_requested = false, note = case when starts_with(note, $3) then null else note end where id = $1 and mail_account_id = $2 and status = 'paused' returning id", [input.runId, input.accountId, STALLED]);
    if (rows.length === 0) return false;
    await queueCleanupJob(tx, CLEANUP_JOBS.run, input);
    return true;
  });
}

/** What ends a run early: conversations not reached yet are marked "not run". */
export async function endCleanupRunEarly(tx: Queryable, runId: string, note: string): Promise<void> {
  await tx.query("update cleanup_run_items set status = 'not_run' where run_id = $1 and status = 'pending'", [runId]);
  await tx.query("update cleanup_runs set status = 'cancelled', finished_at = now(), pause_requested = false, cancel_requested = false, note = $2 where id = $1", [runId, note]);
}

export const CANCELLED_NOTE = "Cancelled before it finished. What was already changed stays changed until you undo it.";

/** True while a batch of the run is with the mailbox and its outcome is not known yet. */
const hasBatchOut = async (tx: Queryable, runId: string) => (await tx.query("select 1 from cleanup_run_items where run_id = $1 and status = 'sent' limit 1", [runId])).length > 0;

/**
 * Stop a run for good. A paused run ends at once; a running one ends after
 * the batch it is on. Whatever it already changed stays changed and can be undone.
 */
export async function cancelCleanupRun(db: Db, input: { accountId: string; runId: string }): Promise<boolean> {
  return db.tx(async (tx) => {
    const [run] = await tx.query("select status from cleanup_runs where id = $1 and mail_account_id = $2 for update", [input.runId, input.accountId]);
    if (!run) return false;
    if (run.status === "paused") {
      if (!(await hasBatchOut(tx, input.runId))) await endCleanupRunEarly(tx, input.runId, CANCELLED_NOTE);
      else {
        await tx.query("update cleanup_runs set status = 'queued', cancel_requested = true where id = $1", [input.runId]);
        await queueCleanupJob(tx, CLEANUP_JOBS.run, input);
      }
      return true;
    }
    if (run.status !== "queued" && run.status !== "running") return false;
    await tx.query("update cleanup_runs set cancel_requested = true where id = $1", [input.runId]);
    return true;
  });
}

/**
 * Put back everything a run changed, all its batches, newest first. Allowed
 * once the run has stopped (finished, cancelled or paused; undoing a paused
 * run also ends it). False when there is nothing of this account to undo.
 * If part of the undo fails the run stays undoable and can be asked again.
 */
export async function requestCleanupUndo(db: Db, input: { accountId: string; runId: string }): Promise<boolean> {
  return db.tx(async (tx) => {
    const [run] = await tx.query("select status from cleanup_runs where id = $1 and mail_account_id = $2 for update", [input.runId, input.accountId]);
    if (!run || !["done", "cancelled", "paused"].includes(run.status)) return false;
    const changed = await tx.query("select 1 from cleanup_run_items where run_id = $1 and changed limit 1", [input.runId]);
    if (changed.length === 0 || (await hasBatchOut(tx, input.runId))) return false;
    if (run.status === "paused") await tx.query("update cleanup_run_items set status = 'not_run' where run_id = $1 and status = 'pending'", [input.runId]);
    await tx.query("update cleanup_runs set status = 'undoing', pause_requested = false, cancel_requested = false, undo_note = null where id = $1", [input.runId]);
    await tx.query("update cleanup_run_batches set undo_state = null where run_id = $1 and undo_state in ('failed', 'requested')", [input.runId]);
    await queueCleanupJob(tx, CLEANUP_JOBS.undo, input);
    return true;
  });
}

export type CleanupRunStatus = {
  id: string;
  scanId: string | null;
  presetId: string | null;
  presetName: string | null;
  trigger: "manual" | "scheduled";
  period: string | null;
  criteria: CleanupCriteria;
  action: CleanupAction;
  status: "preparing" | "queued" | "running" | "paused" | "done" | "cancelled" | "held" | "undoing" | "undone" | "failed";
  /** Conversations the preview matched. */
  previewed: number;
  /** Conversations this run set out to change. Less than `previewed` when the cap applied. */
  total: number;
  /** Dealt with so far, whatever the outcome. */
  processed: number;
  /** Changed (archived, labelled or marked read). */
  done: number;
  /** Already in the wanted state: nothing to change, nothing to undo. */
  unchanged: number;
  /** Left alone because they no longer matched when their turn came. */
  skipped: number;
  failed: number;
  /** Conversations with a change still in place that an undo would put back. */
  toUndo: number;
  /** Not reached because the run was cancelled. */
  notRun: number;
  undone: number;
  undoFailed: number;
  pauseRequested: boolean;
  cancelRequested: boolean;
  /** True when the run has stopped and changed something that can be put back now. */
  undoable: boolean;
  note: string | null;
  undoNote: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  undoneAt: Date | null;
};

const RUN_SELECT = `select r.*, c.* from cleanup_runs r
  left join lateral (
    select count(*) filter (where status not in ('pending', 'sent'))::int as processed,
           count(*) filter (where status = 'done')::int as n_done,
           count(*) filter (where status = 'unchanged')::int as n_unchanged,
           count(*) filter (where status = 'skipped')::int as n_skipped,
           count(*) filter (where status = 'failed')::int as n_failed,
           count(*) filter (where status = 'not_run')::int as n_not_run,
           count(*) filter (where status = 'undone')::int as n_undone,
           count(*) filter (where status = 'undo_failed')::int as n_undo_failed,
           count(*) filter (where changed and status in ('done', 'failed', 'undo_failed'))::int as n_to_undo
    from cleanup_run_items where run_id = r.id
  ) c on true`;

const toRun = (row: any): CleanupRunStatus => ({
  id: row.id, scanId: row.scan_id, presetId: row.preset_id, presetName: row.preset_name, trigger: row.trigger, period: row.period, criteria: row.criteria, action: row.action,
  status: row.status, previewed: row.previewed, total: row.total, processed: row.processed, done: row.n_done, unchanged: row.n_unchanged, skipped: row.n_skipped,
  failed: row.n_failed, notRun: row.n_not_run, undone: row.n_undone, undoFailed: row.n_undo_failed, pauseRequested: row.pause_requested, cancelRequested: row.cancel_requested,
  toUndo: row.n_to_undo, undoable: ["done", "cancelled", "paused"].includes(row.status) && row.n_to_undo > 0,
  note: row.note, undoNote: row.undo_note, createdAt: row.created_at, finishedAt: row.finished_at, undoneAt: row.undone_at,
});

/** Progress and outcome of one run. Null when it is not this account's. */
export async function getCleanupRun(db: Queryable, accountId: string, runId: string): Promise<CleanupRunStatus | null> {
  const [row] = await db.query(`${RUN_SELECT} where r.id = $1 and r.mail_account_id = $2`, [runId, accountId]);
  return row ? toRun(row) : null;
}

/** The account's runs, newest first: by hand and scheduled, including scheduled runs that were held. */
export async function listCleanupRuns(db: Queryable, accountId: string, opts: { limit?: number; offset?: number; presetId?: string } = {}): Promise<CleanupRunStatus[]> {
  const rows = await db.query(
    `${RUN_SELECT} where r.mail_account_id = $1 and ($2::text is null or r.preset_id = $2) order by r.created_at desc, r.id offset $3 limit $4`,
    [accountId, opts.presetId ?? null, Math.max(0, opts.offset ?? 0), Math.max(1, Math.min(100, opts.limit ?? 30))],
  );
  return rows.map(toRun);
}

export const countCleanupRuns = async (db: Queryable, accountId: string): Promise<number> =>
  (await db.query<{ n: number }>("select count(*)::int as n from cleanup_runs where mail_account_id = $1", [accountId]))[0]!.n;

/** The run that is not finished yet (queued, running, paused or being undone), if any. */
export async function activeCleanupRun(db: Queryable, accountId: string): Promise<CleanupRunStatus | null> {
  const [row] = await db.query(`${RUN_SELECT} where r.mail_account_id = $1 and r.status in ('queued', 'running', 'paused', 'undoing') order by r.created_at desc limit 1`, [accountId]);
  return row ? toRun(row) : null;
}

export type CleanupRunItem = { position: number; threadId: string; sender: string; subject: string; status: string; detail: string | null };

/** Conversations of a run in the given states (for example the ones skipped or failed), in run order. Null when it is not this account's. */
export async function listCleanupRunItems(db: Queryable, accountId: string, runId: string, opts: { statuses?: string[]; limit?: number; offset?: number } = {}): Promise<CleanupRunItem[] | null> {
  if ((await db.query("select 1 from cleanup_runs where id = $1 and mail_account_id = $2", [runId, accountId])).length === 0) return null;
  const rows = await db.query(
    "select position, thread_id, sender, subject, status, detail from cleanup_run_items where run_id = $1 and ($2::text[] is null or status = any($2)) order by position offset $3 limit $4",
    [runId, opts.statuses?.length ? opts.statuses : null, Math.max(0, opts.offset ?? 0), Math.max(1, Math.min(500, opts.limit ?? 100))],
  );
  return rows.map((row) => ({ position: row.position, threadId: row.thread_id, sender: row.sender, subject: row.subject, status: row.status, detail: row.detail }));
}
