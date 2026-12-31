import type { Db } from "../db";
import { memberMay } from "../mailboxes";

const REASON = "the person who asked for this can no longer do it in this mailbox.";

/**
 * Whether a queued request may still run. Requests the app made itself name
 * nobody and always may. One whose person has lost the right is ended here,
 * with the reason, and false is returned. Only requests that have not started
 * are looked at: half-done work is finished rather than left half-done.
 */
export async function onlyIfStillAllowed(db: Db, batchId: string): Promise<boolean> {
  const [batch] = await db.query("select mail_account_id, kind, requested_by from mailbox_batches where id = $1 and status = 'queued'", [batchId]);
  if (!batch?.requested_by) return true;
  if (await memberMay(db, batch.requested_by, batch.mail_account_id, batch.kind === "send_draft" ? "send" : "act")) return true;
  await db.tx(async (tx) => {
    const ended = await tx.query(
      `update mailbox_batches set status = case kind when 'send_draft' then 'cancelled' when 'ops' then 'done' else 'failed' end, draft_input = null, finished_at = now(), error = $2
       where id = $1 and status = 'queued' returning kind`,
      [batchId, `${batch.kind === "send_draft" ? "Cancelled" : "Not done"}: ${REASON}`],
    );
    if (ended[0]?.kind === "ops") await tx.query("update mailbox_batch_items set status = 'failed', error = $2 where batch_id = $1 and status = 'pending'", [batchId, `Not done: ${REASON}`]);
  });
  return false;
}
