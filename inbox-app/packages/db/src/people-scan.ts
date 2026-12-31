import { randomUUID } from "node:crypto";
import type { MailReader } from "@app/mail";
import type { Db, Queryable } from "./db";
import { importLeadsFromLog } from "./leads";
import { newId, PeopleError, recordPeopleMessage } from "./people";
import { enqueue } from "./queue";
import type { MailAccount } from "./repo";

/** Filling the address book from the mail that is already in the mailbox. Reads only, page by page, and picks up where it stopped. */

export const PEOPLE_JOBS = { scan: "people-scan" } as const;
export const PEOPLE_SCAN_CAPS = [300, 1000, 5000] as const;
export type PeopleScan = { id: string; status: "queued" | "scanning" | "done" | "failed"; threads: number; emails: number; cap: number; truncated: boolean; error: string | null; createdAt: Date; finishedAt: Date | null };

export async function latestPeopleScan(db: Queryable, accountId: string): Promise<PeopleScan | null> {
  const [row] = await db.query("select * from people_scans where mail_account_id = $1 order by created_at desc limit 1", [accountId]);
  return row ? { id: row.id, status: row.status, threads: row.threads, emails: row.emails, cap: row.cap, truncated: row.truncated, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at } : null;
}

export async function requestPeopleScan(db: Db, accountId: string, cap: number): Promise<string> {
  return db.tx(async (tx) => {
    const id = newId("ps");
    const rows = await tx.query("insert into people_scans (id, mail_account_id, cap) values ($1, $2, $3) on conflict do nothing returning id", [id, accountId, cap]);
    if (rows.length === 0) throw new PeopleError("Your mailbox is being read already.", 409);
    await queueScan(tx, accountId, id);
    return id;
  });
}
const queueScan = (tx: Queryable, accountId: string, scanId: string) => enqueue(tx, { type: PEOPLE_JOBS.scan, key: `${PEOPLE_JOBS.scan}:${scanId}:${randomUUID()}`, payload: { accountId, scanId } });

const isGone = (error: unknown) => /not found|\b404\b|invalid id/i.test(error instanceof Error ? error.message : String(error));

/** One slice of reading. The place to go on from is saved after each page; an email noted twice counts once. */
export async function runPeopleScan(db: Db, reader: MailReader, account: MailAccount, scanId: string, opts: { sliceMs?: number; pageSize?: number; beat?: () => Promise<unknown> } = {}): Promise<"done" | "more" | "skipped"> {
  const [scan] = await db.query("update people_scans set status = 'scanning' where id = $1 and mail_account_id = $2 and status in ('queued', 'scanning') returning *", [scanId, account.id]);
  if (!scan) return "skipped";
  const started = Date.now();
  let cursor: string | null = scan.cursor;
  let threads: number = scan.threads;
  for (;;) {
    await opts.beat?.();
    const page = await reader.listThreads({ view: "all", cursor: cursor ?? undefined, limit: Math.min(opts.pageSize ?? 50, scan.cap - threads) });
    let emails = 0;
    for (const { threadId } of page.threads) {
      try {
        for (const message of (await reader.getThread(threadId)).messages) { await recordPeopleMessage(db, account.id, account.email, message); emails++; }
      } catch (error) {
        if (!isGone(error)) throw error; // the mailbox is down: the job tries again from this page
      }
    }
    threads += page.threads.length;
    cursor = page.nextCursor;
    const done = !cursor || threads >= scan.cap;
    if (done) await importLeadsFromLog(db, account.id);
    await db.query("update people_scans set threads = $2, emails = emails + $3, cursor = $4, truncated = $5, status = case when $6 then 'done' else status end, finished_at = case when $6 then now() end where id = $1", [scanId, threads, emails, cursor, done && Boolean(cursor), done]);
    if (done) return "done";
    if (Date.now() - started >= (opts.sliceMs ?? 15_000)) { await queueScan(db, account.id, scanId); return "more"; }
  }
}
export const failPeopleScan = (db: Queryable, scanId: string, error: string) =>
  db.query("update people_scans set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('queued', 'scanning')", [scanId, error.slice(0, 300)]);
