import {
  advanceCleanupRun, advanceCleanupUndo, CLEANUP_JOBS, CLEANUP_SCAN_SLICE_MS, continueCleanupScan, failCleanupScan, failScheduledCleanup, getAccount, runCleanupScan, runScheduledCleanup,
  skipScheduledCleanup, stallCleanupRun, stallCleanupUndo,
  type Db, type Job, type MailAccount,
} from "@app/db";
import { readOnly, type MailReader } from "@app/mail";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Inbox cleanup jobs (see packages/db/src/cleanup-*.ts for what each does).
 *
 * This feature never holds a mail provider that can write. Every job gets the
 * account's provider wrapped by `readOnly`, which has the six read methods
 * and nothing else. The changes a cleanup makes (archive, add a label, mark
 * read) are queued as ordinary mailbox batches with `requestMailboxOps`, so
 * they are applied, recorded and undone by the mailbox feature. There is no
 * call here, or in the code it uses, that deletes or trashes mail.
 */

const isFinalAttempt = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Tell the queue a long job is alive, so it is not handed to a second worker. */
const keepAlive = (db: Db, job: Job) => () => db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);

/** The job's account and a way to read its mailbox: null while it is disconnected. Null altogether when the account is gone, and its rows with it. */
async function context(engine: Engine, job: Job): Promise<{ account: MailAccount; reader: MailReader | null } | null> {
  if (typeof job.payload.accountId !== "string") return null;
  const account = await getAccount(engine.db, job.payload.accountId);
  return account && { account, reader: account.status === "active" ? readOnly(engine.providerFor(account)) : null };
}

/** Both ids of a run's job. A job without them matches nothing. */
const runOf = (job: Job) => ({ accountId: String(job.payload.accountId ?? ""), runId: String(job.payload.runId ?? "") });

/** A preview: one read-only pass over the mailbox, in slices so other jobs get their turn. Resumes from the last saved page when retried. */
registerHandler(CLEANUP_JOBS.scan, async (engine, job) => {
  const scanId = String(job.payload.scanId ?? "");
  const ctx = await context(engine, job);
  if (!ctx) return;
  if (!ctx.reader) return failCleanupScan(engine.db, scanId, "The mailbox is not connected.");
  try {
    const outcome = await runCleanupScan(engine.db, ctx.reader, ctx.account, scanId, { beat: keepAlive(engine.db, job), sliceMs: CLEANUP_SCAN_SLICE_MS });
    if (outcome === "more") await continueCleanupScan(engine.db, { accountId: ctx.account.id, scanId });
  } catch (error) {
    if (isFinalAttempt(job)) return failCleanupScan(engine.db, scanId, `The mailbox could not be read: ${text(error)}`);
    throw error;
  }
});

/** One step of a run: settle the batch that is out, check the next conversations again, send the next batch. */
registerHandler(CLEANUP_JOBS.run, async (engine, job) => {
  const ctx = await context(engine, job);
  if (!ctx) return;
  try {
    await advanceCleanupRun(engine.db, ctx.reader, ctx.account, runOf(job).runId, { waits: Number(job.payload.waits ?? 0) });
  } catch (error) {
    if (isFinalAttempt(job)) return stallCleanupRun(engine.db, runOf(job), `the mailbox could not be read (${text(error)}).`);
    throw error;
  }
});

/** One step of putting a whole run back. */
registerHandler(CLEANUP_JOBS.undo, async (engine, job) => {
  const ctx = await context(engine, job);
  if (!ctx) return;
  if (!ctx.reader) return stallCleanupUndo(engine.db, runOf(job), "The mailbox is not connected.");
  try {
    await advanceCleanupUndo(engine.db, ctx.account, runOf(job).runId, { waits: Number(job.payload.waits ?? 0) });
  } catch (error) {
    if (isFinalAttempt(job)) return stallCleanupUndo(engine.db, runOf(job), `${text(error)}.`);
    throw error;
  }
});

/** A saved cleanup's scheduled run for one period. At most once per period; always leaves the next period queued. */
registerHandler(CLEANUP_JOBS.scheduled, async (engine, job) => {
  const ctx = await context(engine, job);
  if (!ctx) return;
  if (!ctx.reader) return skipScheduledCleanup(engine.db, job);
  try {
    await runScheduledCleanup(engine.db, ctx.reader, ctx.account, job, { beat: keepAlive(engine.db, job), sliceMs: CLEANUP_SCAN_SLICE_MS });
  } catch (error) {
    if (isFinalAttempt(job)) return failScheduledCleanup(engine.db, job.id, text(error));
    throw error;
  }
});
