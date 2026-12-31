import { randomUUID } from "node:crypto";
import {
  CLEANUP_AGE_BUCKETS, CLEANUP_SCAN_CAP, cleanupAgeBucket, evaluateCleanup, factsFromSummary, factsFromThread, matchesCleanup, parseCleanupAction, parseCleanupCriteria,
  type CleanupAction, type CleanupCriteria, type ThreadFacts,
} from "@app/core";
import type { MailReader, ThreadDetail } from "@app/mail";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import type { MailAccount } from "./repo";

/**
 * Inbox cleanup, part one: the preview. A scan is one read-only pass over the
 * mailbox that records which conversations fall under the criteria. Nothing
 * here can change mail: the scan is handed a `MailReader`, which has no write
 * method. Runs (cleanup-runs.ts, cleanup-engine.ts) act only on what a scan found.
 */

export const CLEANUP_JOBS = { scan: "cleanup-scan", run: "cleanup-run", undo: "cleanup-undo", scheduled: "cleanup-scheduled" } as const;
/** A preview older than this cannot be run: scan again. */
export const CLEANUP_PREVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PAGE = 100;
/** How long one scan job works before it queues a continuation, so new mail is not kept waiting behind a long preview. */
export const CLEANUP_SCAN_SLICE_MS = 8_000;
/** Previews nobody ran are removed after this many days, used ones later. */
const KEEP_UNUSED_DAYS = 7;
const KEEP_USED_DAYS = 60;

export type CleanupRequest<T> = ({ ok: true } & T) | { ok: false; error: string };

/**
 * Queue a preview. Returns at once; follow it with `getCleanupScan`. A preview
 * the account still has running is cancelled first: one at a time is enough.
 */
export async function requestCleanupScan(db: Db, input: { accountId: string; criteria: unknown; action?: unknown; presetId?: string | null; scanCap?: number }): Promise<CleanupRequest<{ scanId: string }>> {
  const parsed = parseCleanupCriteria(input.criteria);
  if (!parsed.ok) return parsed;
  const action = input.action === undefined ? null : parseCleanupAction(input.action);
  if (action && !action.ok) return action;
  return db.tx(async (tx) => {
    if (input.presetId && (await tx.query("select 1 from cleanup_presets where id = $1 and mail_account_id = $2", [input.presetId, input.accountId])).length === 0) return { ok: false as const, error: "That saved cleanup was not found." };
    // A scheduled cleanup's own preview is left alone.
    await tx.query("update cleanup_scans s set cancel_requested = true where s.mail_account_id = $1 and s.status in ('queued', 'scanning') and not exists (select 1 from cleanup_runs r where r.scan_id = s.id)", [input.accountId]);
    await tx.query(
      `delete from cleanup_scans s where s.mail_account_id = $1 and s.status not in ('queued', 'scanning')
         and s.created_at < now() - make_interval(days => case when exists (select 1 from cleanup_runs r where r.scan_id = s.id) then $3::int else $2::int end)`,
      [input.accountId, KEEP_UNUSED_DAYS, KEEP_USED_DAYS],
    );
    const scanId = `cs_${randomUUID()}`;
    const cap = Math.max(1, Math.min(CLEANUP_SCAN_CAP, input.scanCap ?? CLEANUP_SCAN_CAP));
    await tx.query("insert into cleanup_scans (id, mail_account_id, preset_id, criteria, action, scan_cap) values ($1, $2, $3, $4, $5, $6)", [scanId, input.accountId, input.presetId ?? null, JSON.stringify(parsed.value), action ? JSON.stringify(action.value) : null, cap]);
    await enqueue(tx, { type: CLEANUP_JOBS.scan, key: `${CLEANUP_JOBS.scan}:${scanId}`, payload: { accountId: input.accountId, scanId } });
    return { ok: true as const, scanId };
  });
}

/** Ask a running preview to stop. It stops after the page it is on. True when there was one to stop. */
export async function cancelCleanupScan(db: Queryable, input: { accountId: string; scanId: string }): Promise<boolean> {
  const rows = await db.query("update cleanup_scans set cancel_requested = true where id = $1 and mail_account_id = $2 and status in ('queued', 'scanning') returning id", [input.scanId, input.accountId]);
  return rows.length > 0;
}

export type CleanupScanStatus = {
  id: string;
  presetId: string | null;
  criteria: CleanupCriteria;
  /** What the person meant to do with the result when they asked for the preview. */
  action: CleanupAction | null;
  status: "queued" | "scanning" | "done" | "cancelled" | "failed";
  scanCap: number;
  scanned: number;
  matched: number;
  /** Conversations the mailbox would not open. They are not in the preview and a run leaves them alone. */
  unreadable: number;
  /** True when the scan stopped at its cap and older mail was not looked at. */
  truncated: boolean;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  /** The run that used this preview, if any. */
  runId: string | null;
  /** True when the preview is finished, found something, is fresh enough and has not been used. */
  runnable: boolean;
};

const toScan = (row: any, now = new Date()): CleanupScanStatus => ({
  id: row.id, presetId: row.preset_id, criteria: row.criteria, action: row.action, status: row.status, scanCap: row.scan_cap, scanned: row.scanned, matched: row.matched, unreadable: row.unreadable,
  truncated: row.truncated, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at, runId: row.run_id ?? null,
  runnable: row.status === "done" && row.matched > 0 && !row.run_id && now.getTime() - new Date(row.finished_at ?? row.created_at).getTime() < CLEANUP_PREVIEW_MAX_AGE_MS,
});

const SCAN_SELECT = "select s.*, (select r.id from cleanup_runs r where r.scan_id = s.id) as run_id from cleanup_scans s";

/** Where a preview stands. Null when it is not this account's. */
export async function getCleanupScan(db: Queryable, accountId: string, scanId: string): Promise<CleanupScanStatus | null> {
  const [row] = await db.query(`${SCAN_SELECT} where s.id = $1 and s.mail_account_id = $2`, [scanId, accountId]);
  return row ? toScan(row) : null;
}

/** The account's newest preview started by hand, whatever its state. */
export async function latestCleanupScan(db: Queryable, accountId: string): Promise<CleanupScanStatus | null> {
  const [row] = await db.query(
    `${SCAN_SELECT} where s.mail_account_id = $1 and not exists (select 1 from cleanup_runs r where r.scan_id = s.id and r.trigger = 'scheduled') order by s.created_at desc, s.id limit 1`,
    [accountId],
  );
  return row ? toScan(row) : null;
}

export type CleanupBreakdown = {
  /** The senders with the most matching conversations, largest first. */
  bySender: { sender: string; name: string | null; count: number }[];
  /** Matching conversations from senders not listed in `bySender`. */
  otherSenders: number;
  senderCount: number;
  byAge: { label: string; count: number }[];
  oldest: Date | null;
  newest: Date | null;
  /** Matches that are out of the inbox already: archiving changes nothing for them. */
  alreadyArchived: number;
  /** Matches with nothing unread: marking as read changes nothing for them. */
  alreadyRead: number;
};

/** What a preview found, by sender and by age. Null when it is not this account's. */
export async function getCleanupBreakdown(db: Queryable, accountId: string, scanId: string, opts: { senders?: number; now?: Date } = {}): Promise<CleanupBreakdown | null> {
  const [scan] = await db.query("select id, coalesce(finished_at, created_at) as at from cleanup_scans where id = $1 and mail_account_id = $2", [scanId, accountId]);
  if (!scan) return null;
  const top = Math.max(1, Math.min(50, opts.senders ?? 10));
  const senders = await db.query("select sender, max(sender_name) as name, count(*)::int as n from cleanup_scan_matches where scan_id = $1 group by sender order by n desc, sender", [scanId]);
  const ages = await db.query<{ at: Date; in_inbox: boolean; unread: boolean }>("select last_activity_at as at, in_inbox, unread from cleanup_scan_matches where scan_id = $1", [scanId]);
  const now = opts.now ?? new Date(scan.at);
  const byAge = CLEANUP_AGE_BUCKETS.map((label) => ({ label, count: 0 }));
  let oldest: Date | null = null;
  let newest: Date | null = null;
  for (const { at } of ages) {
    byAge[cleanupAgeBucket(at, now)]!.count++;
    if (!oldest || at < oldest) oldest = at;
    if (!newest || at > newest) newest = at;
  }
  return {
    bySender: senders.slice(0, top).map((row) => ({ sender: row.sender, name: row.name, count: row.n })),
    otherSenders: senders.slice(top).reduce((sum, row) => sum + row.n, 0), senderCount: senders.length, byAge, oldest, newest,
    alreadyArchived: ages.filter((row) => !row.in_inbox).length, alreadyRead: ages.filter((row) => !row.unread).length,
  };
}

export type CleanupMatch = { threadId: string; sender: string; senderName: string | null; subject: string; snippet: string; lastActivityAt: Date; messageCount: number; unread: boolean };

/** A page of what a preview found, oldest first (the order a run works in). Optionally one sender's only. */
export async function listCleanupMatches(db: Queryable, accountId: string, scanId: string, opts: { offset?: number; limit?: number; sender?: string } = {}): Promise<{ matches: CleanupMatch[]; total: number } | null> {
  if ((await db.query("select 1 from cleanup_scans where id = $1 and mail_account_id = $2", [scanId, accountId])).length === 0) return null;
  const sender = opts.sender?.trim().toLowerCase() || null;
  const rows = await db.query(
    `select *, count(*) over ()::int as total from cleanup_scan_matches where scan_id = $1 and ($2::text is null or sender = $2)
     order by last_activity_at, thread_id offset $3 limit $4`,
    [scanId, sender, Math.max(0, Math.floor(opts.offset ?? 0)), Math.max(1, Math.min(200, Math.floor(opts.limit ?? 50)))],
  );
  return {
    total: rows[0]?.total ?? 0,
    matches: rows.map((row) => ({ threadId: row.thread_id, sender: row.sender, senderName: row.sender_name, subject: row.subject, snippet: row.snippet, lastActivityAt: row.last_activity_at, messageCount: row.message_count, unread: row.unread })),
  };
}

// ---- used by the worker -----------------------------------------------------

/** Which of these conversations a rule of this app ever changed, including changes that were undone later. */
export async function cleanupThreadsActedOn(db: Queryable, accountId: string, threadIds: string[]): Promise<Set<string>> {
  if (threadIds.length === 0) return new Set();
  const rows = await db.query<{ thread_id: string }>(
    `select distinct d.thread_id from decisions d join actions_log a on a.decision_id = d.id
     where d.mail_account_id = $1 and d.thread_id = any($2) and a.status in ('applied', 'executing', 'unknown', 'undone')`,
    [accountId, threadIds],
  );
  return new Set(rows.map((row) => row.thread_id));
}

const usesAppRecords = (criteria: CleanupCriteria) => criteria.conditions.some((condition) => condition.kind === "untouched");

/** The mailbox says the conversation does not exist (any more), as opposed to "could not answer". */
const isGone = (error: unknown) => /not found|\b404\b|invalid id/i.test(error instanceof Error ? error.message : String(error));

export type CleanupFacts = {
  found: Map<string, { facts: ThreadFacts; thread: ThreadDetail }>;
  /** Conversations that exist, or may, but could not be read, with the error. One that is gone is in neither list. */
  unreadable: Map<string, string>;
};

/**
 * Full facts for conversations, read through the reader. One conversation
 * that will not open is reported as unreadable, never as "does not match".
 * When the first three all refuse, the mailbox is down: that throws, so the
 * job is retried instead of recording an outage as an answer.
 */
export async function readCleanupFacts(db: Queryable, reader: MailReader, accountId: string, criteria: CleanupCriteria, threadIds: string[]): Promise<CleanupFacts> {
  const acted = usesAppRecords(criteria) ? await cleanupThreadsActedOn(db, accountId, threadIds) : null;
  const found: CleanupFacts["found"] = new Map();
  const unreadable: CleanupFacts["unreadable"] = new Map();
  for (const threadId of threadIds) {
    try {
      const thread = await reader.getThread(threadId);
      found.set(threadId, { thread, facts: factsFromThread(thread.messages, thread.drafts, { appActed: acted ? acted.has(threadId) : undefined }) });
    } catch (error) {
      if (isGone(error)) continue;
      const message = error instanceof Error ? error.message : String(error);
      unreadable.set(threadId, message.slice(0, 300));
      if (found.size === 0 && unreadable.size >= 3) throw new Error(message);
    }
  }
  return { found, unreadable };
}

export type ScanOutcome = "done" | "cancelled" | "skipped" | "more";

/**
 * Work on a preview: page through the mailbox newest first, rule out what
 * the list entry alone rules out, open the rest and record the matches.
 * Progress, the matches and the place to continue from are saved together
 * after every page, so an interrupted scan picks up where it stopped and a
 * match is never recorded twice. `beat` is called once per page (the worker
 * uses it to keep its hold on the job). With `sliceMs`, answers "more" once
 * that much time has gone by and there is mail left: call it again to go on.
 */
export async function runCleanupScan(
  db: Db, reader: MailReader, account: MailAccount, scanId: string, opts: { now?: Date; beat?: () => Promise<unknown>; pageSize?: number; sliceMs?: number } = {},
): Promise<ScanOutcome> {
  const [scan] = await db.query("update cleanup_scans set status = 'scanning' where id = $1 and mail_account_id = $2 and status in ('queued', 'scanning') returning *", [scanId, account.id]);
  if (!scan) return "skipped";
  const criteria = scan.criteria as CleanupCriteria;
  const now = opts.now ?? new Date();
  const started = Date.now();

  let cursor: string | null = scan.cursor;
  let scanned: number = scan.scanned;
  for (;;) {
    await opts.beat?.();
    const [flag] = await db.query<{ cancel_requested: boolean }>("select cancel_requested from cleanup_scans where id = $1", [scanId]);
    if (!flag || flag.cancel_requested) {
      await db.query("update cleanup_scans set status = 'cancelled', finished_at = now(), cursor = null where id = $1", [scanId]);
      return "cancelled";
    }

    const page = await reader.listThreads({ view: criteria.scope === "inbox" ? "inbox" : "all", cursor: cursor ?? undefined, limit: Math.min(opts.pageSize ?? PAGE, scan.scan_cap - scanned) });
    const candidates = page.threads.filter((thread) => evaluateCleanup(criteria, factsFromSummary(thread, account.email), now).match !== false);
    const { found, unreadable } = await readCleanupFacts(db, reader, account.id, criteria, candidates.map((thread) => thread.threadId));
    const matches = candidates.flatMap((summary) => {
      const detail = found.get(summary.threadId);
      if (!detail || !matchesCleanup(criteria, detail.facts, now)) return [];
      const received = detail.thread.messages.filter((message) => !message.isOutbound);
      const newest = received[received.length - 1]!;
      return [{ summary, facts: detail.facts, from: newest.from, subject: newest.subject || summary.subject, count: detail.thread.messages.length }];
    });

    scanned += page.threads.length;
    cursor = page.nextCursor;
    // The last page and the end of the scan are one write: a scan never restarts because it stopped in between.
    const done = !cursor || scanned >= scan.scan_cap;
    await db.tx(async (tx) => {
      if (matches.length > 0) {
        await tx.query(
          `insert into cleanup_scan_matches (scan_id, thread_id, sender, sender_name, subject, snippet, last_activity_at, message_count, unread, in_inbox)
           select $1, * from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::int[], $9::boolean[], $10::boolean[])
           on conflict do nothing`,
          [
            scanId, matches.map((m) => m.summary.threadId), matches.map((m) => m.from.email.toLowerCase()), matches.map((m) => m.from.name ?? null), matches.map((m) => m.subject.slice(0, 300)),
            matches.map((m) => m.summary.snippet.slice(0, 200)), matches.map((m) => m.facts.lastActivityAt), matches.map((m) => m.count), matches.map((m) => m.facts.unread === true),
            matches.map((m) => m.facts.inInbox !== false),
          ],
        );
      }
      await tx.query(
        `update cleanup_scans set scanned = $2, cursor = $3, unreadable = unreadable + $4, matched = (select count(*) from cleanup_scan_matches where scan_id = $1),
           status = case when $5 then 'done' else status end, finished_at = case when $5 then now() end, truncated = $6 where id = $1`,
        [scanId, scanned, done ? null : cursor, unreadable.size, done, done && Boolean(cursor)],
      );
    });
    if (done) return "done";
    if (opts.sliceMs !== undefined && Date.now() - started >= opts.sliceMs) return "more";
  }
}

/** Queue the next slice of a preview. */
export const continueCleanupScan = (db: Queryable, input: { accountId: string; scanId: string }) =>
  enqueue(db, { type: CLEANUP_JOBS.scan, key: `${CLEANUP_JOBS.scan}:${input.scanId}:${randomUUID()}`, payload: input });

/** Mark a preview as failed (after the job's last attempt). */
export async function failCleanupScan(db: Queryable, scanId: string, error: string): Promise<void> {
  await db.query("update cleanup_scans set status = 'failed', error = $2, finished_at = now() where id = $1 and status in ('queued', 'scanning')", [scanId, error.slice(0, 500)]);
}
