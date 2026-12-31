import { statusLabelFor } from "@app/core";
import { getAccount, getReplyThreadById, getStatusLabelSettings, labelsOnThread, STATUS_LABEL_JOBS, type Db, type Job, type StatusLabelRow } from "@app/db";
import { inverseOf, type MailProvider } from "@app/mail";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * Keeps one status label per conversation in step with reply tracking.
 *
 * Whose label is it? A label is the app's only when `status_labels` says so.
 * The row is written before the mailbox is changed, and only after checking
 * that no message of the conversation carries that label already. If one
 * does, the user put it there: nothing is added, and it is never removed.
 */
const forget = (db: Db, row: Pick<StatusLabelRow, "message_id" | "label" | "reply_thread_id">) =>
  db.query("delete from status_labels where message_id = $1 and label = $2 and reply_thread_id = $3", [row.message_id, row.label, row.reply_thread_id]);

async function sync(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId, threadRowId } = job.payload as { accountId: string; threadRowId: string };
  const account = await getAccount(db, accountId);
  if (!account || account.status !== "active") return;
  // The transaction only holds locks: this conversation, and the setting (so "remove all" waits for us). Records are written outside it, at once.
  await db.tx(async (lock) => {
    const { enabled, names } = await getStatusLabelSettings(lock, accountId, true);
    if (!enabled) return;
    await lock.query("select pg_advisory_xact_lock(hashtext($1))", [`status-label:${threadRowId}`]);
    const thread = await getReplyThreadById(db, accountId, threadRowId);
    if (!thread) return;
    const want = statusLabelFor(thread.state, names);
    const ours = await labelsOnThread(db, threadRowId);
    // Already right. If the user has since taken it off, that is their choice until the status changes.
    if (ours.length === 1 && ours[0]!.label === want && ours[0]!.state === "on") return;

    const provider = engine.providerFor(account);
    const { messages } = await provider.getThread(thread.thread_id);
    for (const row of ours.filter((entry) => entry.label !== want)) {
      if (messages.some((message) => message.id === row.message_id)) await provider.removeLabel(row.message_id, row.label);
      await forget(db, row);
    }

    const started = ours.find((entry) => entry.label === want);
    if (started) {
      if (started.state === "adding") await put(db, provider, started, true);
      return;
    }
    const target = messages[messages.length - 1];
    if (!target) return;
    // Without a list of labels it is impossible to know which are the user's, so nothing is touched.
    if (messages.some((message) => message.labels === undefined)) throw new Error("The mailbox did not say which labels this conversation has");
    if (messages.some((message) => message.labels!.includes(want))) return; // the user's own label already says it
    await db.query("insert into status_labels (mail_account_id, reply_thread_id, message_id, label) values ($1, $2, $3, $4)", [accountId, threadRowId, target.id, want]);
    await put(db, provider, { reply_thread_id: threadRowId, message_id: target.id, label: want }, false);
  });
}

/** Add a label whose row exists. `retry`: an earlier attempt was interrupted, so finding it there means that attempt added it. */
async function put(db: Db, provider: MailProvider, row: Pick<StatusLabelRow, "message_id" | "label" | "reply_thread_id">, retry: boolean): Promise<void> {
  const inverse = (await provider.addLabel(row.message_id, row.label)) ?? (retry ? inverseOf(row.message_id, { op: "add_label", label: row.label }) : null);
  // Null: it appeared in the moment since we looked. The user added it, so it is theirs.
  if (!inverse) return void (await forget(db, row));
  await db.query("update status_labels set state = 'on', inverse = $4 where message_id = $1 and label = $2 and reply_thread_id = $3", [row.message_id, row.label, row.reply_thread_id, JSON.stringify(inverse)]);
}

/** Take back every label the app added, and only those. Safe to repeat. */
async function clear(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const { accountId } = job.payload as { accountId: string };
  const account = await getAccount(db, accountId);
  if (!account || (await getStatusLabelSettings(db, accountId)).enabled) return; // turned on again in the meantime
  const provider = engine.providerFor(account);
  const rows = await db.query<StatusLabelRow & { thread_id: string }>("select l.*, t.thread_id from status_labels l join reply_threads t on t.id = l.reply_thread_id where l.mail_account_id = $1 order by l.created_at", [accountId]);
  let failed = 0;
  for (const [index, row] of rows.entries()) {
    if (index % 20 === 0) await db.query("update jobs set locked_at = now() where id = $1 and status = 'running'", [job.id]);
    try {
      await provider.removeLabel(row.message_id, row.label);
      await forget(db, row);
    } catch (error) {
      // A message that is gone has no label to take off. Anything else is tried again.
      const thread = await provider.getThread(row.thread_id).catch(() => null);
      if (thread && !thread.messages.some((message) => message.id === row.message_id)) {
        await forget(db, row);
        continue;
      }
      failed++;
      await db.query("update status_labels set error = $3 where message_id = $1 and label = $2", [row.message_id, row.label, (error instanceof Error ? error.message : String(error)).slice(0, 300)]);
    }
  }
  if (failed === 0) return void (await db.query("update status_label_settings set cleared_at = now() where mail_account_id = $1 and not enabled", [accountId]));
  // After the last attempt the screen shows what is left, with a button to try again.
  if (job.attempts < job.max_attempts) throw new Error(`${failed} label(s) could not be removed`);
}

registerHandler(STATUS_LABEL_JOBS.sync, sync);
registerHandler(STATUS_LABEL_JOBS.clear, clear);
