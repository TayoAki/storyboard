import { findMessageUnsubscribeLink } from "@app/core";
import { ARCHIVE_JOB, ARCHIVE_UNDO_JOB, getAccount, recordSenderMessage, type Job } from "@app/db";
import type { Inverse } from "@app/mail";
import { onMessage, registerHandler } from "../hooks";

/**
 * Senders: counts every inbound email for its sender, and runs the
 * "archive existing mail" batches started from the senders screen.
 *
 * The unsubscribe link comes from the email's List-Unsubscribe header when it
 * has a safe https link there, otherwise from the body text, and is only
 * stored: an arriving email never makes the app contact anyone. Asking a
 * sender happens in unsubscribe.ts, after a person pressed the button.
 */
onMessage("senders", async ({ engine, account, message, decisionId, plan, reprocessed }) => {
  if (message.isOutbound) return;
  let archived = false;
  let neededApproval = false;
  if (decisionId) {
    const actions = await engine.db.query<{ type: string; status: string }>("select type, status from actions_log where decision_id = $1", [decisionId]);
    // "pending" means policy let it run on its own; it executes right after this hook.
    archived = actions.some((action) => action.type === "archive" && ["pending", "executing", "applied"].includes(action.status));
    neededApproval = actions.some((action) => action.status === "awaiting_approval");
  }
  const link = findMessageUnsubscribeLink(message);
  const offer = message.headers?.listUnsubscribe;
  await recordSenderMessage(engine.db, {
    accountId: account.id,
    messageId: message.id,
    from: message.from,
    receivedAt: message.receivedAt,
    unsubscribeUrl: link?.url ?? null,
    oneClick: link?.source === "header" && offer?.oneClick === true,
    mailto: offer?.mailto ?? null,
    matched: Boolean(plan?.matched),
    archived,
    neededApproval,
    // An email processed again was counted the first time; only what became of it is brought up to date.
    refresh: reprocessed,
    read: message.isRead,
  });
});

type Batch = { id: string; mail_account_id: string; status: string; action: "archive" | "mark_read" };
type Item = { message_id: string; status: string; inverse: Inverse | null };

/** How one email of a run is put back. */
const BACK = { archive: "unarchive", mark_read: "mark_unread" } as const;

const isFinalAttempt = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * Archive every email in a batch, or mark it read, keeping the inverse the provider returns
 * for each so the batch can be undone. Safe to retry: finished items are
 * skipped and archiving twice changes nothing.
 */
registerHandler(ARCHIVE_JOB, async (engine, job) => {
  const { db } = engine;
  const [batch] = await db.query<Batch>("select id, mail_account_id, status, action from sender_archive_batches where id = $1", [job.payload.batchId]);
  if (!batch || !["queued", "running"].includes(batch.status)) return;
  const account = await getAccount(db, batch.mail_account_id);
  if (!account || account.status !== "active") return;
  await db.query("update sender_archive_batches set status = 'running' where id = $1", [batch.id]);

  // Only emails this app has a decision for, in this account. Anything else is refused, not archived.
  await db.query(
    `update sender_archive_items i set status = 'failed', error = 'Not an email this app has handled'
     where i.batch_id = $1 and i.status in ('pending', 'working')
       and not exists (select 1 from decisions d where d.mail_account_id = $2 and d.message_id = i.message_id)`,
    [batch.id, account.id],
  );

  const provider = engine.providerFor(account);
  const items = await db.query<Item>("select message_id, status, inverse from sender_archive_items where batch_id = $1 and status in ('pending', 'working') order by message_id", [batch.id]);
  const set = (messageId: string, status: string, inverse: Inverse | null, error: string | null) =>
    db.query("update sender_archive_items set status = $3, inverse = $4, error = $5 where batch_id = $1 and message_id = $2", [batch.id, messageId, status, inverse ? JSON.stringify(inverse) : null, error]);

  let failures = 0;
  let lastError = "";
  for (const item of items) {
    const interrupted = item.status === "working";
    await set(item.message_id, "working", null, null);
    try {
      const inverse = await (batch.action === "mark_read" ? provider.markRead(item.message_id) : provider.archive(item.message_id));
      if (inverse) await set(item.message_id, "archived", inverse, null);
      // A worker died between the change and writing the inverse. Assume the email was ours to
      // restore: an email back in the inbox by mistake is seen; one left archived is not.
      else if (interrupted) await set(item.message_id, "archived", { op: BACK[batch.action], messageId: item.message_id }, null);
      else await set(item.message_id, "unchanged", null, null);
    } catch (error) {
      failures++;
      lastError = text(error);
      await set(item.message_id, isFinalAttempt(job) ? "failed" : "pending", null, lastError);
    }
  }
  if (failures > 0 && !isFinalAttempt(job)) throw new Error(`${failures} email(s) could not be changed: ${lastError}`);
  await db.query("update sender_archive_batches set status = 'done', finished_at = now() where id = $1", [batch.id]);
});

/** Put a batch back: apply each stored inverse once. Emails the batch did not change are left alone. */
registerHandler(ARCHIVE_UNDO_JOB, async (engine, job) => {
  const { db } = engine;
  const [batch] = await db.query<Batch>("select id, mail_account_id, status, action from sender_archive_batches where id = $1", [job.payload.batchId]);
  if (!batch || batch.status !== "undoing") return;
  const account = await getAccount(db, batch.mail_account_id);
  if (!account) return;
  const provider = engine.providerFor(account);
  const items = await db.query<Item>("select message_id, status, inverse from sender_archive_items where batch_id = $1 and status = 'archived' order by message_id", [batch.id]);

  let failures = 0;
  let lastError = "";
  for (const item of items) {
    const inverse = item.inverse;
    try {
      // The stored inverse must be exactly the way back for this same email.
      if (!inverse || inverse.op !== BACK[batch.action] || inverse.messageId !== item.message_id) throw new Error("No way back was recorded for this email");
      await provider.applyInverse(inverse);
      await db.query("update sender_archive_items set status = 'undone', error = null where batch_id = $1 and message_id = $2", [batch.id, item.message_id]);
    } catch (error) {
      failures++;
      lastError = text(error);
      await db.query("update sender_archive_items set error = $3 where batch_id = $1 and message_id = $2", [batch.id, item.message_id, lastError]);
    }
  }
  if (failures > 0 && !isFinalAttempt(job)) throw new Error(`${failures} email(s) could not be restored: ${lastError}`);
  // After the last attempt, a batch with emails still archived goes back to "done" so Undo can be tried again.
  if (failures > 0) await db.query("update sender_archive_batches set status = 'done' where id = $1", [batch.id]);
  else await db.query("update sender_archive_batches set status = 'undone', undone_at = now() where id = $1", [batch.id]);
});
