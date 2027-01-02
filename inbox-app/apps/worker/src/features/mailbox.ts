import { getAccount, MAILBOX_JOBS, requestMailboxOps, type Db, type Job, type MailAccount } from "@app/db";
import { applyMailOp, DraftNotFound, inverseOf, MAIL_OP_NAMES, type Inverse, type MailOp, type MailOpName, type MailProvider, type SaveDraftInput } from "@app/mail";
import { registerHandler } from "../hooks";

/**
 * Runs what a signed-in person asked for by hand (see packages/db/src/mailbox.ts):
 * batches of reversible changes and their undo, saving and deleting drafts,
 * and sending a draft. Rule policy does not apply to these: the person chose
 * them. Every job reaches the mailbox through the provider of the account
 * that owns the request, and nothing else.
 */

type Batch = {
  id: string; mail_account_id: string; kind: string; status: string; draft_id: string | null; draft_input: SaveDraftInput | null;
};
type Item = { position: number; op: MailOpName; label: string | null; target_kind: "thread" | "message"; target_id: string; status: string; inverses: Inverse[]; working_on: string | null };

const isFinalAttempt = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);
/** Tell the queue a long job is alive, so it is not handed to a second worker. */
const keepAlive = (db: Db, job: Job) => db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);

async function load(db: Db, job: Job, kind: string): Promise<Batch | null> {
  const id = (job.payload.batchId ?? job.payload.sendId) as string | undefined;
  return (await db.query<Batch>("select id, mail_account_id, kind, status, draft_id, draft_input from mailbox_batches where id = $1 and kind = $2", [id, kind]))[0] ?? null;
}

const activeAccount = async (db: Db, batch: Batch): Promise<MailAccount | null> => {
  const account = await getAccount(db, batch.mail_account_id);
  return account && account.status === "active" ? account : null;
};

const NOT_CONNECTED = "The mailbox is not connected.";
const toOp = (item: Item): MailOp => (item.op === "add_label" || item.op === "remove_label" ? { op: item.op, label: item.label ?? "" } : { op: item.op });

/** The messages of a conversation a change is about. Moving mail in or out of the inbox never takes anything out of the trash. */
async function messagesFor(provider: MailProvider, threadId: string, op: MailOp): Promise<string[]> {
  const { messages } = await provider.getThread(threadId, { trashed: op.op === "untrash" });
  const moves = op.op === "archive" || op.op === "unarchive";
  return messages.filter((message) => !(moves && message.isTrashed)).map((message) => message.id);
}

/**
 * Apply a batch of reversible changes, in order. For each message really
 * changed, the inverse the provider returned is stored at once, so the batch
 * can be undone as a whole.
 *
 * Safe to retry: finished items are skipped, and repeating a change that was
 * already made returns no inverse, so nothing is recorded twice. If an
 * attempt stopped while one message was being changed (the worker died, or
 * the provider call failed part-way), that one message is assumed to have
 * been changed by this batch when it is found already changed on the retry.
 */
registerHandler(MAILBOX_JOBS.ops, async (engine, job) => {
  const { db } = engine;
  const batch = await load(db, job, "ops");
  if (!batch || !["queued", "running"].includes(batch.status)) return;
  const account = await activeAccount(db, batch);
  if (!account) {
    await db.query("update mailbox_batch_items set status = 'failed', error = $2 where batch_id = $1 and status in ('pending', 'working')", [batch.id, NOT_CONNECTED]);
    await db.query("update mailbox_batches set status = 'done', finished_at = now() where id = $1", [batch.id]);
    return;
  }
  await db.query("update mailbox_batches set status = 'running' where id = $1", [batch.id]);
  const provider = engine.providerFor(account);
  const items = await db.query<Item>(
    "select position, op, label, target_kind, target_id, status, inverses, working_on from mailbox_batch_items where batch_id = $1 and status in ('pending', 'working') order by position",
    [batch.id],
  );

  let failures = 0;
  let lastError = "";
  for (const item of items) {
    await keepAlive(db, job);
    const where = [batch.id, item.position];
    const op = toOp(item);
    // The message an earlier attempt was on when it stopped: its change may have happened without being recorded.
    const suspect = item.working_on;
    const recorded = [...item.inverses];
    await db.query("update mailbox_batch_items set status = 'working', error = null where batch_id = $1 and position = $2", where);
    try {
      const messageIds = item.target_kind === "thread" ? await messagesFor(provider, item.target_id, op) : [item.target_id];
      for (const messageId of messageIds) {
        await db.query("update mailbox_batch_items set working_on = $3 where batch_id = $1 and position = $2", [...where, messageId]);
        let inverse = await applyMailOp(provider, messageId, op);
        if (!inverse && suspect === messageId && !recorded.some((entry) => "messageId" in entry && entry.messageId === messageId)) inverse = inverseOf(messageId, op);
        if (inverse) recorded.push(inverse);
        await db.query("update mailbox_batch_items set inverses = $3, working_on = null where batch_id = $1 and position = $2", [...where, JSON.stringify(recorded)]);
      }
      await db.query("update mailbox_batch_items set status = $3, working_on = null, error = null where batch_id = $1 and position = $2", [...where, recorded.length > 0 ? "done" : "unchanged"]);
    } catch (error) {
      failures++;
      lastError = text(error);
      // `working_on` is kept: the next attempt needs to know which message was in flight.
      await db.query("update mailbox_batch_items set status = $3, error = $4 where batch_id = $1 and position = $2", [...where, isFinalAttempt(job) ? "failed" : "pending", lastError]);
    }
  }
  if (failures > 0 && !isFinalAttempt(job)) throw new Error(`${failures} change(s) could not be made: ${lastError}`);
  await db.query("update mailbox_batches set status = 'done', finished_at = now() where id = $1", [batch.id]);
});

const isStateInverse = (inverse: any): inverse is Exclude<Inverse, { op: "delete_draft" }> =>
  inverse && typeof inverse.messageId === "string" && MAIL_OP_NAMES.includes(inverse.op) && (!String(inverse.op).endsWith("_label") || typeof inverse.label === "string");

/**
 * Put a batch back: apply every stored inverse, newest change first. Items
 * the batch did not change are left alone. Applying an inverse twice changes
 * nothing more, so a retry is safe.
 */
registerHandler(MAILBOX_JOBS.undo, async (engine, job) => {
  const { db } = engine;
  const batch = await load(db, job, "ops");
  if (!batch || batch.status !== "undoing") return;
  const account = await getAccount(db, batch.mail_account_id);
  if (!account) return;
  const provider = engine.providerFor(account);
  // A failed item may still have changed some messages before it failed; those are put back too.
  const items = await db.query<Item>(
    `select position, op, label, target_kind, target_id, status, inverses, working_on from mailbox_batch_items
     where batch_id = $1 and status in ('done', 'failed') and jsonb_array_length(inverses) > 0 order by position desc`,
    [batch.id],
  );

  let failures = 0;
  let lastError = "";
  for (const item of items) {
    await keepAlive(db, job);
    try {
      for (const inverse of [...item.inverses].reverse()) {
        if (!isStateInverse(inverse)) throw new Error("No way back was recorded for this change");
        await provider.applyInverse(inverse);
      }
      await db.query(
        "update mailbox_batch_items set status = case when status = 'done' then 'undone' else status end, inverses = '[]', error = case when status = 'done' then null else error end where batch_id = $1 and position = $2",
        [batch.id, item.position],
      );
    } catch (error) {
      failures++;
      lastError = text(error);
      await db.query("update mailbox_batch_items set error = $3 where batch_id = $1 and position = $2", [batch.id, item.position, lastError]);
    }
  }
  if (failures > 0 && !isFinalAttempt(job)) throw new Error(`${failures} change(s) could not be put back: ${lastError}`);
  // After the last attempt, a batch with changes still in place goes back to "done" so Undo can be tried again.
  if (failures > 0) await db.query("update mailbox_batches set status = 'done' where id = $1", [batch.id]);
  else await db.query("update mailbox_batches set status = 'undone', undone_at = now() where id = $1", [batch.id]);
});

/** End a draft request. The draft's text is removed from the row whatever the outcome. */
const finishDraft = (db: Db, id: string, status: "done" | "failed", extra: { draftId?: string | null; created?: boolean; error?: string } = {}) =>
  db.query(
    `update mailbox_batches set status = $2, draft_id = coalesce($3, draft_id), result = $4, error = $5, draft_input = null, finished_at = now() where id = $1`,
    [id, status, extra.draftId ?? null, extra.created === undefined ? null : JSON.stringify({ created: extra.created }), extra.error ?? null],
  );

/**
 * Save a draft the user wrote. Changing an existing draft can be repeated, so
 * it is retried. Creating one cannot: it is attempted once, and an
 * interrupted or failed attempt ends the request instead of risking a copy.
 */
registerHandler(MAILBOX_JOBS.saveDraft, async (engine, job) => {
  const { db } = engine;
  const batch = await load(db, job, "save_draft");
  if (!batch || !["queued", "working"].includes(batch.status)) return;
  const input = batch.draft_input;
  if (!input) return void (await finishDraft(db, batch.id, "failed", { error: "The draft's text is no longer on record. Save it again." }));
  const creating = !input.draftId;
  if (batch.status === "working" && creating) {
    return void (await finishDraft(db, batch.id, "failed", { error: "Interrupted while saving the draft. Check your Drafts folder before trying again." }));
  }
  const account = await activeAccount(db, batch);
  if (!account) return void (await finishDraft(db, batch.id, "failed", { error: NOT_CONNECTED }));

  const claimed = await db.query("update mailbox_batches set status = 'working' where id = $1 and status = $2 returning id", [batch.id, batch.status]);
  if (claimed.length === 0) return;
  try {
    const saved = await engine.providerFor(account).saveDraft(input);
    await finishDraft(db, batch.id, "done", { draftId: saved.draftId, created: saved.created });
  } catch (error) {
    if (creating || isFinalAttempt(job) || error instanceof DraftNotFound) return void (await finishDraft(db, batch.id, "failed", { error: `Could not save the draft: ${text(error)}` }));
    throw error; // an update that failed: the job retries with backoff
  }
});

/** Delete an unsent draft. Deleting twice changes nothing, so a retry is safe. */
registerHandler(MAILBOX_JOBS.deleteDraft, async (engine, job) => {
  const { db } = engine;
  const batch = await load(db, job, "delete_draft");
  if (!batch || batch.status !== "queued" || !batch.draft_id) return;
  const account = await activeAccount(db, batch);
  if (!account) return void (await finishDraft(db, batch.id, "failed", { error: NOT_CONNECTED }));
  try {
    await engine.providerFor(account).deleteDraft(batch.draft_id);
    await finishDraft(db, batch.id, "done");
  } catch (error) {
    if (isFinalAttempt(job)) return void (await finishDraft(db, batch.id, "failed", { error: `Could not delete the draft: ${text(error)}` }));
    throw error;
  }
});

const endSend = (db: Db, id: string, status: "sent" | "failed" | "unknown", extra: { result?: unknown; error?: string } = {}) =>
  db.query("update mailbox_batches set status = $2, result = $3, error = $4, finished_at = now() where id = $1", [id, status, extra.result ? JSON.stringify(extra.result) : null, extra.error ?? null]);

/**
 * Send a draft the user wrote, at most once. The request is marked "sending"
 * before the provider is called. If a run finds it already "sending", an
 * earlier run was interrupted mid-send: it is marked "unknown" for the person
 * to check, and is never sent again on its own. A send the provider refuses
 * is "failed" and is not retried either. Whatever happens after the claim,
 * a later run of this job can only mark the request "unknown", never send.
 */
registerHandler(MAILBOX_JOBS.sendDraft, async (engine, job) => {
  const { db } = engine;
  const send = await load(db, job, "send_draft");
  if (!send) return;
  if (send.status === "sending") {
    return void (await endSend(db, send.id, "unknown", { error: "Interrupted while sending. Not retried, to avoid sending twice. Check your Sent folder." }));
  }
  if (send.status !== "queued" || !send.draft_id) return; // cancelled, or already settled
  const account = await activeAccount(db, send);

  // Claim it. A cancel that got in first wins, and nothing is sent.
  const claimed = await db.query("update mailbox_batches set status = 'sending' where id = $1 and status = 'queued' returning id", [send.id]);
  if (claimed.length === 0) return;
  if (!account) return void (await endSend(db, send.id, "failed", { error: NOT_CONNECTED }));
  let result: { messageId: string };
  try {
    result = await engine.providerFor(account).sendDraft(send.draft_id);
  } catch (error) {
    return void (await endSend(db, send.id, "failed", { error: text(error) }));
  }
  // If this write fails the job runs again, finds the request still "sending" and marks it "unknown": it is not sent twice.
  await endSend(db, send.id, "sent", { result });
  // "Send and archive": an ordinary change of its own, so it is listed under Recent changes and can be undone.
  const [after] = await db.query<{ archive_thread: string | null }>("select archive_thread from compose_sends where send_id = $1", [send.id]);
  if (after?.archive_thread) await requestMailboxOps(db, { accountId: account.id, ops: [{ op: "archive", threadId: after.archive_thread }], label: "Archived 1 conversation" });
});
