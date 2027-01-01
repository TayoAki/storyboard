import { randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/** Most emails one "archive existing mail" click will touch, newest first. Run it again for the rest. */
export const MAX_ARCHIVE_BATCH = 2000;
export const ARCHIVE_JOB = "senders-archive";
export const ARCHIVE_UNDO_JOB = "senders-archive-undo";

export type BulkAction = "archive" | "mark_read";

export type ArchiveBatch = {
  id: string;
  action: BulkAction;
  label: string;
  /** queued | running | done | undoing | undone */
  status: string;
  total: number;
  /** Emails dealt with so far, whatever the outcome. */
  processed: number;
  archived: number;
  /** Already archived before the batch ran, so left alone and not part of an undo. */
  unchanged: number;
  failed: number;
  restored: number;
  createdAt: Date;
  finishedAt: Date | null;
  undoneAt: Date | null;
};

/**
 * Queue a batch that archives the emails the app already knows about from
 * these senders. Only emails recorded in `decisions` for this account are
 * listed, so the worker can never be pointed at anything else. Returns null
 * when there is nothing to archive.
 */
export async function createArchiveBatch(db: Db, accountId: string, senderIds: string[], options: { action?: BulkAction; /** What the run is called, such as the category. */ name?: string } = {}): Promise<{ id: string; total: number } | null> {
  return db.tx(async (tx) => {
    const senders = await tx.query<{ id: string; email: string }>(
      "select id, email from senders where mail_account_id = $1 and id = any($2) order by message_count desc",
      [accountId, senderIds],
    );
    if (senders.length === 0) return null;
    const id = `sab_${randomUUID()}`;
    const people = senders.length === 1 ? senders[0]!.email : `${senders.length} senders`;
    const label = options.name ? `${options.name} (${people})` : people;
    const action = options.action ?? "archive";
    await tx.query("insert into sender_archive_batches (id, mail_account_id, label, action) values ($1, $2, $3, $4)", [id, accountId, label, action]);
    const items = await tx.query(
      `insert into sender_archive_items (batch_id, message_id, sender_id)
       select $1, d.message_id, m.sender_id
       from sender_messages m
       join decisions d on d.mail_account_id = m.mail_account_id and d.message_id = m.message_id
       where m.mail_account_id = $2 and m.sender_id = any($3)
       order by m.received_at desc limit ${MAX_ARCHIVE_BATCH}
       returning message_id`,
      [id, accountId, senders.map((s) => s.id)],
    );
    if (items.length === 0) {
      await tx.query("delete from sender_archive_batches where id = $1", [id]);
      return null;
    }
    await tx.query("update sender_archive_batches set total = $2 where id = $1", [id, items.length]);
    await enqueue(tx, { type: ARCHIVE_JOB, key: `${ARCHIVE_JOB}:${id}`, payload: { batchId: id } });
    return { id, total: items.length };
  });
}

/** Ask the worker to put a finished batch back in the inbox. One-shot per run of the batch. */
export async function requestArchiveUndo(db: Db, accountId: string, batchId: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query(
      "update sender_archive_batches set status = 'undoing' where id = $1 and mail_account_id = $2 and status = 'done' returning id",
      [batchId, accountId],
    );
    if (rows.length === 0) return false;
    // A batch can be undone again after a partly failed undo, so the key carries a nonce.
    await enqueue(tx, { type: ARCHIVE_UNDO_JOB, key: `${ARCHIVE_UNDO_JOB}:${batchId}:${randomUUID()}`, payload: { batchId } });
    return true;
  });
}

export async function listArchiveBatches(db: Queryable, accountId: string, limit = 8): Promise<ArchiveBatch[]> {
  const rows = await db.query(
    `select b.*, c.* from sender_archive_batches b
     left join lateral (
       select count(*) filter (where status not in ('pending', 'working'))::int as processed,
              count(*) filter (where status = 'archived')::int as archived,
              count(*) filter (where status = 'unchanged')::int as unchanged,
              count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where status = 'undone')::int as restored
       from sender_archive_items where batch_id = b.id
     ) c on true
     where b.mail_account_id = $1 order by b.created_at desc limit $2`,
    [accountId, limit],
  );
  return rows.map((row) => ({
    id: row.id, action: row.action, label: row.label, status: row.status, total: row.total,
    processed: row.processed, archived: row.archived, unchanged: row.unchanged, failed: row.failed, restored: row.restored,
    createdAt: row.created_at, finishedAt: row.finished_at, undoneAt: row.undone_at,
  }));
}
