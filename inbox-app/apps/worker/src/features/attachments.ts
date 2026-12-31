import { DRAFT_FILES_JOB, finishDraftFiles, getAccount, loadDraftFiles, requestDraftFiles, RULE_FILES_JOB, type Job } from "@app/db";
import { DraftNotFound } from "@app/mail";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Puts files on drafts: the ones the user attached in the composer, and the
 * ones the user chose for a rule that drafts a reply. Files go on drafts only.
 * Nothing here can send, and no model and no email has a say in which file.
 */
const isFinalAttempt = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** One request. Repeating it gives the same result (see `setDraftFiles`), so a failure is retried. Returns the error, or null. */
async function run(engine: Engine, batchId: string, final: boolean): Promise<string | null> {
  const { db } = engine;
  const work = await loadDraftFiles(db, batchId);
  if (!work) return null;
  const end = async (error: string | null) => {
    await finishDraftFiles(db, batchId, error);
    return error;
  };
  const account = await getAccount(db, work.accountId);
  if (!account || account.status !== "active") return end("The mailbox is not connected.");
  // Never put half of what was asked for on a draft without saying so.
  if (work.missing > 0) return end("One of the files is no longer here. Add it again.");
  try {
    await engine.providerFor(account).setDraftFiles(work.draftId, work.files);
  } catch (error) {
    if (error instanceof DraftNotFound) return end("The draft was sent or deleted in the meantime.");
    if (final) return end(`The files could not be attached: ${text(error)}`);
    throw error;
  }
  return end(null);
}

registerHandler(DRAFT_FILES_JOB, async (engine, job) => void (await run(engine, String(job.payload.batchId), isFinalAttempt(job))));

/** A rule has drafted a reply (see the trigger in 211_attachments.sql): put the files the user chose for that rule on it. */
registerHandler(RULE_FILES_JOB, async (engine, job) => {
  const { db } = engine;
  const actionId = String(job.payload.actionId);
  const [use] = await db.query<{ mail_account_id: string; draft_id: string; file_ids: string[] }>("select mail_account_id, draft_id, file_ids from rule_file_uses where action_id = $1 and status = 'queued'", [actionId]);
  if (!use) return;
  const settle = (status: "attached" | "skipped" | "failed", note: string | null) => db.query("update rule_file_uses set status = $2, note = $3, finished_at = now() where action_id = $1", [actionId, status, note]);
  const account = await getAccount(db, use.mail_account_id);
  if (!account || account.status !== "active") return void (await settle("failed", "The mailbox was not connected."));

  let files = use.file_ids;
  const present = (await db.query<{ id: string }>("select id from library_files where mail_account_id = $1 and id = any($2)", [account.id, files])).map((row) => row.id);
  files = files.filter((id) => present.includes(id));
  if (files.length === 0) return void (await settle("skipped", "The file was deleted before the draft was ready."));
  if (!(await engine.providerFor(account).getDraft(use.draft_id))) return void (await settle("skipped", "The draft was sent or deleted before the files could be added."));

  const request = await db.tx((tx) => requestDraftFiles(tx, { accountId: account.id, draftId: use.draft_id, keep: "all", fileIds: files }));
  if (!request.ok) {
    // The user may be saving this very draft right now. Come back shortly.
    if ("code" in request && request.code === "busy" && !isFinalAttempt(job)) throw new Error(request.error);
    return void (await settle("code" in request && request.code === "sending" ? "skipped" : "failed", request.error));
  }
  const problem = await run(engine, request.batchId, true);
  await settle(problem ? "failed" : "attached", problem ?? (files.length < use.file_ids.length ? "One of the files had been deleted." : null));
});
