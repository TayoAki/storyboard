import { randomUUID } from "node:crypto";
import { snoozeProblem } from "@app/core";
import { joinTx, Refused } from "./compose";
import type { Db, Queryable } from "./db";
import { requestMailboxOps, type MailboxOp } from "./mailbox";
import { enqueue } from "./queue";

/**
 * Putting a conversation aside until a time.
 *
 * Both changes to the mailbox are ordinary batches (`requestMailboxOps`): it
 * leaves the inbox, and later it comes back unread. So they are logged, the
 * worker's retry rules apply, and the learning part knows them as the app's.
 *
 * Coming back exactly once: the row goes from "waiting" to "returned" in one
 * guarded update, in the same transaction that queues the batch. Whoever is
 * first (the clock, new mail, the user) does it; everybody else finds nothing
 * waiting.
 */
export const SNOOZE_JOB = "mail-snooze-return";
export const SNOOZED_CAPTION = "Snoozed";
export const RETURNED_CAPTION = "Back from snooze";
export const MAX_SNOOZE_AT_ONCE = 100;

export type SnoozeReason = "time" | "new_mail" | "by_hand";
export type Snooze = {
  id: string; threadId: string; subject: string; who: string; until: Date; createdAt: Date;
  status: "waiting" | "returned" | "gone"; returnedBecause: SnoozeReason | null; returnedAt: Date | null;
  /** The mailbox refused to put it back in the inbox: the user has to know. */
  returnFailed: boolean;
  /** It could not be taken out of the inbox. It is still there. */
  snoozeFailed: boolean;
};

const failed = (column: string) => `exists (select 1 from mailbox_batch_items i where i.batch_id = s.${column} and i.status = 'failed')`;
const SELECT = `select s.*, ${failed("return_batch_id")} as return_failed, ${failed("snooze_batch_id")} as snooze_failed from mail_snoozes s`;
const toSnooze = (row: any): Snooze => ({
  id: row.id, threadId: row.thread_id, subject: row.subject, who: row.who, until: row.until, createdAt: row.created_at, status: row.status,
  returnedBecause: row.returned_because, returnedAt: row.returned_at, returnFailed: row.return_failed, snoozeFailed: row.snooze_failed,
});

const wake = (db: Queryable, accountId: string, id: string, at: Date) => enqueue(db, { type: SNOOZE_JOB, key: `${SNOOZE_JOB}:${id}:${at.getTime()}`, payload: { accountId, snoozeId: id }, runAt: at });

export type SnoozeInput = { accountId: string; until: Date; threads: { threadId: string; subject?: string; who?: string }[]; now?: Date };
export type SnoozeResult = { ok: true; batchId: string; count: number; /** Of the snoozes, in the order of the conversations. */ ids: string[] } | { ok: false; error: string };

/** Take conversations out of the inbox until a time. One that is already snoozed gets the new time. */
export async function snoozeThreads(db: Db, input: SnoozeInput): Promise<SnoozeResult> {
  const { accountId, until } = input;
  const threads = [...new Map(input.threads.map((thread) => [thread.threadId, thread])).values()];
  const problem = snoozeProblem(until, input.now ?? new Date());
  if (problem) return { ok: false, error: problem };
  if (threads.length === 0) return { ok: false, error: "Choose at least one conversation." };
  if (threads.length > MAX_SNOOZE_AT_ONCE) return { ok: false, error: `At most ${MAX_SNOOZE_AT_ONCE} conversations can be snoozed at once.` };
  try {
    return await db.tx(async (tx) => {
      const ops: MailboxOp[] = threads.map(({ threadId }) => ({ op: "archive", threadId }));
      const batch = await requestMailboxOps(joinTx(tx), { accountId, ops, label: `${SNOOZED_CAPTION} ${threads.length === 1 ? "1 conversation" : `${threads.length} conversations`}` });
      if (!batch.ok) throw new Refused("refused", batch.error);
      const ids: string[] = [];
      for (const thread of threads) {
        const [row] = await tx.query<{ id: string }>(
          `insert into mail_snoozes (id, mail_account_id, thread_id, subject, who, until, snooze_batch_id) values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (mail_account_id, thread_id) where status = 'waiting' do update set until = excluded.until, snooze_batch_id = excluded.snooze_batch_id returning id`,
          [`snz_${randomUUID()}`, accountId, thread.threadId, (thread.subject ?? "").slice(0, 300), (thread.who ?? "").slice(0, 200), until, batch.batchId],
        );
        await wake(tx, accountId, row!.id, until);
        ids.push(row!.id);
      }
      return { ok: true as const, batchId: batch.batchId, count: threads.length, ids };
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.message };
    throw error;
  }
}

/** Another time for one that is still waiting. Its old wake-up finds a later time and does nothing. */
export async function moveSnooze(db: Db, input: { accountId: string; id: string; until: Date; now?: Date }): Promise<{ ok: true } | { ok: false; error: string; missing?: boolean }> {
  const problem = snoozeProblem(input.until, input.now ?? new Date());
  if (problem) return { ok: false, error: problem };
  return db.tx(async (tx) => {
    const rows = await tx.query("update mail_snoozes set until = $3 where id = $1 and mail_account_id = $2 and status = 'waiting' returning id", [input.id, input.accountId, input.until]);
    if (rows.length === 0) return { ok: false as const, error: "That conversation is not snoozed.", missing: true };
    await wake(tx, input.accountId, input.id, input.until);
    return { ok: true as const };
  });
}

/**
 * Put a snoozed conversation back in the inbox. `newest` is its newest
 * received message, which is marked unread so that it stands out. Returns the
 * batch, or null when it was not waiting any more (or, for the clock, when its
 * time has been moved).
 */
export async function returnSnooze(db: Db, input: { accountId: string; id: string; reason: SnoozeReason; newest?: string | null }): Promise<string | null> {
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ thread_id: string }>(
      `update mail_snoozes set status = 'returned', returned_because = $3, returned_at = now()
       where id = $1 and mail_account_id = $2 and status = 'waiting' and ($3 <> 'time' or until <= now()) returning thread_id`,
      [input.id, input.accountId, input.reason],
    );
    if (!row) return null;
    const ops: MailboxOp[] = [{ op: "unarchive", threadId: row.thread_id }];
    if (input.newest && input.reason === "time") ops.push({ op: "mark_unread", messageId: input.newest });
    const batch = await requestMailboxOps(joinTx(tx), { accountId: input.accountId, ops, label: RETURNED_CAPTION });
    if (!batch.ok) throw new Error(batch.error);
    await tx.query("update mail_snoozes set return_batch_id = $2 where id = $1", [input.id, batch.batchId]);
    return batch.batchId;
  });
}

/** The conversation was deleted from the mailbox while it was away. */
export const dropSnooze = (db: Queryable, id: string) => db.query("update mail_snoozes set status = 'gone', returned_at = now() where id = $1 and status = 'waiting'", [id]);

export async function getSnooze(db: Queryable, accountId: string, id: string): Promise<Snooze | null> {
  const [row] = await db.query(`${SELECT} where s.id = $1 and s.mail_account_id = $2`, [id, accountId]);
  return row ? toSnooze(row) : null;
}
export async function waitingSnooze(db: Queryable, accountId: string, threadId: string): Promise<Snooze | null> {
  const [row] = await db.query(`${SELECT} where s.mail_account_id = $1 and s.thread_id = $2 and s.status = 'waiting'`, [accountId, threadId]);
  return row ? toSnooze(row) : null;
}
/** What is waiting, soonest first, and what came back lately, newest first. */
export async function listSnoozes(db: Queryable, accountId: string, opts: { recent?: number } = {}): Promise<{ waiting: Snooze[]; recent: Snooze[] }> {
  const [waiting, recent] = await Promise.all([
    db.query(`${SELECT} where s.mail_account_id = $1 and s.status = 'waiting' order by s.until, s.id limit 500`, [accountId]),
    db.query(`${SELECT} where s.mail_account_id = $1 and s.status <> 'waiting' order by s.returned_at desc nulls last, s.id limit $2`, [accountId, opts.recent ?? 20]),
  ]);
  return { waiting: waiting.map(toSnooze), recent: recent.map(toSnooze) };
}
