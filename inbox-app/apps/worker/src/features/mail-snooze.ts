import { dropSnooze, enqueue, getAccount, getMailboxBatch, getSnooze, returnSnooze, SNOOZE_JOB, waitingSnooze } from "@app/db";
import { onMessage, registerHandler } from "../hooks";

/**
 * Bringing snoozed conversations back: when their time comes, or as soon as
 * somebody writes in them. The change itself is an ordinary mailbox batch.
 */
const missing = (error: unknown) => error instanceof Error && /not found|\b404\b/i.test(error.message);

registerHandler(SNOOZE_JOB, async (engine, job) => {
  const { db } = engine;
  const accountId = String(job.payload.accountId);
  const snooze = await getSnooze(db, accountId, String(job.payload.snoozeId));
  if (!snooze || snooze.status !== "waiting" || snooze.until.getTime() > Date.now()) return; // back already, or moved to a time with a job of its own
  const account = await getAccount(db, accountId);
  if (!account) return;
  if (account.status !== "active") {
    // Late rather than forgotten: look again in an hour.
    const runAt = new Date(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000);
    return void (await enqueue(db, { type: SNOOZE_JOB, key: `${SNOOZE_JOB}:${snooze.id}:wait:${runAt.getTime()}`, payload: job.payload, runAt }));
  }
  let newest: string | null = null;
  try {
    const { messages } = await engine.providerFor(account).getThread(snooze.threadId);
    newest = messages.filter((message) => !message.isOutbound).at(-1)?.id ?? null;
  } catch (error) {
    if (missing(error)) return void (await dropSnooze(db, snooze.id));
    // Only the unread mark depends on this read, so on the last try the conversation comes back without it.
    if (job.attempts < job.max_attempts) throw error;
  }
  // Undone from "Recent changes": it is in the inbox already, so there is nothing to bring back.
  const [taken] = await db.query<{ snooze_batch_id: string | null }>("select snooze_batch_id from mail_snoozes where id = $1", [snooze.id]);
  const undone = taken?.snooze_batch_id ? (await getMailboxBatch(db, accountId, taken.snooze_batch_id))?.status === "undone" : false;
  await returnSnooze(db, { accountId, id: snooze.id, reason: undone ? "by_hand" : "time", newest });
});

/** Somebody wrote in a snoozed conversation: the reason to put it off is gone. */
onMessage("mail-snooze", async ({ engine, account, message }) => {
  if (message.isOutbound) return;
  const snooze = await waitingSnooze(engine.db, account.id, message.threadId);
  // Mail that was already there when it was snoozed (processed late) does not count.
  if (snooze && message.receivedAt > snooze.createdAt) await returnSnooze(engine.db, { accountId: account.id, id: snooze.id, reason: "new_mail" });
});
