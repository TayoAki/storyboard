import type { MailReader, ReadThreadOptions, ThreadDetail, ThreadSummary, ThreadView } from "@app/mail";
import type { Queryable } from "./db";
import { quietThreads } from "./mail-quiet";
import { mailReaderFor } from "./mail-reader";
import type { MailAccount } from "./repo";

/**
 * What the mail screen reads: pages of conversations with a marker for the
 * ones the app's rules acted on, one conversation with the app's decisions
 * about its messages, and the unread count. Read-only: every change the
 * screen makes goes through `requestMailboxOps`.
 */

export const MAIL_VIEWS = ["inbox", "starred", "drafts", "sent", "archived", "trash", "all"] as const satisfies readonly ThreadView[];

/**
 * The most pressing thing a rule left on a conversation. "waiting": an action
 * needs approval. "failed": an action failed or could not be confirmed.
 * "done": a rule acted. "scheduled": an action is due later. Null: no rule
 * did anything (no match, or everything was skipped, rejected or cancelled).
 */
export type RuleMarker = "waiting" | "failed" | "done" | "scheduled" | null;
export type MailThreadRow = ThreadSummary & { acted: RuleMarker; /** It can wait: see `quietThreads`. Left out when it cannot. */ quiet?: true };
export type MailThreadPage = { threads: MailThreadRow[]; nextCursor: string | null };

export type MailListInput = { view: ThreadView; label?: string; query?: string; unreadOnly?: boolean; cursor?: string; limit?: number };

/** Provider pages read, at most, to fill one page of the unread filter. */
const UNREAD_SCAN_PAGES = 4;

/**
 * One page of conversations. With `unreadOnly`, whole provider pages are read
 * and filtered (up to four per call), so a page can hold fewer rows than
 * `limit`, or none, while `nextCursor` is still set: keep paging until it is null.
 */
export async function listMailThreads(db: Queryable, account: MailAccount, input: MailListInput, reader: MailReader = mailReaderFor(db, account)): Promise<MailThreadPage> {
  const limit = Math.max(1, Math.min(100, Math.floor(input.limit || 50)));
  const base = { view: input.view, label: input.label || undefined, query: input.query?.trim() || undefined };
  let threads: ThreadSummary[] = [];
  let nextCursor: string | null = input.cursor ?? null;
  if (!input.unreadOnly) {
    const page = await reader.listThreads({ ...base, cursor: input.cursor, limit });
    threads = page.threads;
    nextCursor = page.nextCursor;
  } else {
    for (let scanned = 0; scanned < UNREAD_SCAN_PAGES; scanned++) {
      const page = await reader.listThreads({ ...base, cursor: nextCursor ?? undefined, limit: 100 });
      threads.push(...page.threads.filter((thread) => thread.unread));
      nextCursor = page.nextCursor;
      if (!nextCursor || threads.length >= limit) break;
    }
  }
  const [markers, quiet] = await Promise.all([ruleMarkers(db, account.id, threads.map((thread) => thread.threadId)), quietThreads(db, account.id, threads)]);
  return { threads: threads.map((thread) => ({ ...thread, acted: markers.get(thread.threadId) ?? null, ...(quiet.has(thread.threadId) ? { quiet: true as const } : {}) })), nextCursor };
}

/** What the rules did on each of these conversations. Conversations without a marker are left out. */
export async function ruleMarkers(db: Queryable, accountId: string, threadIds: string[]): Promise<Map<string, RuleMarker>> {
  if (threadIds.length === 0) return new Map();
  const rows = await db.query<{ thread_id: string; marker: Exclude<RuleMarker, null> }>(
    `select d.thread_id,
            case when bool_or(a.status = 'awaiting_approval') then 'waiting'
                 when bool_or(a.status in ('failed', 'unknown')) then 'failed'
                 when bool_or(a.status <> 'scheduled') then 'done'
                 else 'scheduled' end as marker
     from decisions d join actions_log a on a.decision_id = d.id
     where d.mail_account_id = $1 and d.thread_id = any($2::text[]) and a.status not in ('skipped', 'rejected', 'cancelled')
     group by d.thread_id`,
    [accountId, threadIds],
  );
  return new Map(rows.map((row) => [row.thread_id, row.marker]));
}

export type ThreadDecisionAction = {
  id: string; type: string; params: Record<string, string>; status: string; tier: number; error: string | null;
  /** The rule that asked for it, why it has its status, and when it is due (scheduled actions). */
  ruleName: string | null; note: string | null; runAt: string | null;
};
/** A rule that matched the message. `source`: static | pattern | model | thread. */
export type ThreadDecisionMatch = { ruleId: string | null; ruleName: string; source: string; reason: string; confidence: number | null; origin?: string | null };
export type ThreadDecision = {
  id: string;
  messageId: string;
  /** Every rule that matched, in rule order. Empty when none did; `reason` then says why. */
  matches: ThreadDecisionMatch[];
  reason: string;
  status: string;
  createdAt: Date;
  actions: ThreadDecisionAction[];
};

/** The app's decisions about the messages of one conversation, oldest first. Only this account's. */
export async function threadDecisions(db: Queryable, accountId: string, threadId: string, messageIds: string[] = []): Promise<ThreadDecision[]> {
  const rows = await db.query(
    `select d.id, d.message_id, d.reason, d.status, d.created_at,
            coalesce((select jsonb_agg(jsonb_build_object('ruleId', m.rule_id, 'ruleName', m.rule_name, 'source', m.source, 'reason', m.reason, 'confidence', m.confidence, 'origin', m.origin) order by m.position)
                      from decision_matches m where m.decision_id = d.id), '[]'::jsonb) as matches,
            coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'type', a.type, 'params', a.params, 'status', a.status, 'tier', a.tier, 'error', a.error,
                                                          'ruleName', a.rule_name, 'note', a.policy_reason, 'runAt', a.run_at) order by a.position)
                      from actions_log a where a.decision_id = d.id), '[]'::jsonb) as actions
     from decisions d
     where d.mail_account_id = $1 and (d.thread_id = $2 or d.message_id = any($3::text[]))
     order by d.created_at, d.id`,
    [accountId, threadId, messageIds],
  );
  return rows.map((row) => ({
    id: row.id, messageId: row.message_id, matches: row.matches, reason: row.reason, status: row.status, createdAt: row.created_at, actions: row.actions,
  }));
}

export type MailThread = { thread: ThreadDetail; decisions: ThreadDecision[] };

/** True for the error a provider raises when a conversation or message does not exist (or is not this account's). */
export const isMailNotFound = (error: unknown) => error instanceof Error && /not found|\b404\b|does not exist/i.test(error.message);

/** One conversation with the app's decisions. Null when the mailbox has no such conversation; other provider errors are thrown. */
export async function getMailThread(db: Queryable, account: MailAccount, threadId: string, options: ReadThreadOptions = {}, reader: MailReader = mailReaderFor(db, account)): Promise<MailThread | null> {
  let thread: ThreadDetail;
  try {
    thread = await reader.getThread(threadId, options);
  } catch (error) {
    if (isMailNotFound(error)) return null;
    throw error;
  }
  if (options.trashed && thread.messages.length === 0) return null;
  return { thread, decisions: await threadDecisions(db, account.id, threadId, thread.messages.map((message) => message.id)) };
}

export type LabelCount = { name: string; conversations: number; unread: number };
export type LabelCounts = { labels: LabelCount[]; /** Conversations looked at. */ scanned: number; /** False when the mailbox has more than were looked at. */ complete: boolean };

/**
 * How many conversations carry each label. A mailbox reader has no count of
 * its own, so the newest conversations are read, `maxPages` hundreds at most.
 */
export async function countLabels(reader: MailReader, options: { maxPages: number }): Promise<LabelCounts> {
  const counts = new Map<string, LabelCount>((await reader.listLabels()).map(({ name }) => [name, { name, conversations: 0, unread: 0 }]));
  let scanned = 0;
  let cursor: string | null = null;
  for (let page = 0; page < options.maxPages; page++) {
    const { threads, nextCursor }: { threads: ThreadSummary[]; nextCursor: string | null } = await reader.listThreads({ view: "all", limit: 100, cursor: cursor ?? undefined });
    scanned += threads.length;
    for (const thread of threads) {
      for (const label of thread.labels) {
        const count = counts.get(label);
        if (!count) continue;
        count.conversations++;
        if (thread.unread) count.unread++;
      }
    }
    cursor = nextCursor;
    if (!cursor) break;
  }
  return { labels: [...counts.values()].sort((a, b) => a.name.localeCompare(b.name)), scanned, complete: cursor === null };
}

/** The caption on the batch that marks a conversation read when it is opened. Such batches are left out of "recent changes". */
export const OPENED_CAPTION = "Opened a conversation";
