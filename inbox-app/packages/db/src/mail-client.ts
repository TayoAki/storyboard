import type { MailReader, ThreadDetail, ThreadSummary, ThreadView } from "@app/mail";
import type { Queryable } from "./db";
import { mailReaderFor } from "./mail-reader";
import type { MailAccount } from "./repo";

/**
 * What the mail screen reads: pages of conversations with a marker for the
 * ones the app's rules acted on, one conversation with the app's decisions
 * about its messages, and the unread count. Read-only: every change the
 * screen makes goes through `requestMailboxOps`.
 */

export const MAIL_VIEWS = ["inbox", "starred", "drafts", "sent", "archived", "all"] as const satisfies readonly ThreadView[];

/** "done": a rule acted on the conversation. "waiting": a rule's action is waiting for approval. */
export type RuleMarker = "done" | "waiting" | null;
export type MailThreadRow = ThreadSummary & { acted: RuleMarker };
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
  const markers = await ruleMarkers(db, account.id, threads.map((thread) => thread.threadId));
  return { threads: threads.map((thread) => ({ ...thread, acted: markers.get(thread.threadId) ?? null })), nextCursor };
}

/** Which of these conversations a rule acted on (a decision with at least one action). */
export async function ruleMarkers(db: Queryable, accountId: string, threadIds: string[]): Promise<Map<string, RuleMarker>> {
  if (threadIds.length === 0) return new Map();
  const rows = await db.query<{ thread_id: string; waiting: boolean }>(
    `select d.thread_id, bool_or(a.status = 'awaiting_approval') as waiting
     from decisions d join actions_log a on a.decision_id = d.id
     where d.mail_account_id = $1 and d.thread_id = any($2::text[])
     group by d.thread_id`,
    [accountId, threadIds],
  );
  return new Map(rows.map((row) => [row.thread_id, row.waiting ? "waiting" : "done"]));
}

export type ThreadDecisionAction = { id: string; type: string; params: Record<string, string>; status: string; tier: number; error: string | null };
export type ThreadDecision = {
  id: string;
  messageId: string;
  ruleName: string | null;
  /** static | pattern | model | null */
  source: string | null;
  reason: string;
  confidence: number | null;
  status: string;
  createdAt: Date;
  actions: ThreadDecisionAction[];
};

/** The app's decisions about the messages of one conversation, oldest first. Only this account's. */
export async function threadDecisions(db: Queryable, accountId: string, threadId: string, messageIds: string[] = []): Promise<ThreadDecision[]> {
  const rows = await db.query(
    `select d.id, d.message_id, d.rule_name, d.source, d.reason, d.confidence, d.status, d.created_at,
            coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'type', a.type, 'params', a.params, 'status', a.status, 'tier', a.tier, 'error', a.error) order by a.position)
                      from actions_log a where a.decision_id = d.id), '[]'::jsonb) as actions
     from decisions d
     where d.mail_account_id = $1 and (d.thread_id = $2 or d.message_id = any($3::text[]))
     order by d.created_at, d.id`,
    [accountId, threadId, messageIds],
  );
  return rows.map((row) => ({
    id: row.id, messageId: row.message_id, ruleName: row.rule_name, source: row.source, reason: row.reason,
    confidence: row.confidence === null ? null : Number(row.confidence), status: row.status, createdAt: row.created_at, actions: row.actions,
  }));
}

export type MailThread = { thread: ThreadDetail; decisions: ThreadDecision[] };

/** True for the error a provider raises when a conversation or message does not exist (or is not this account's). */
export const isMailNotFound = (error: unknown) => error instanceof Error && /not found|404|does not exist/i.test(error.message);

/** One conversation with the app's decisions. Null when the mailbox has no such conversation; other provider errors are thrown. */
export async function getMailThread(db: Queryable, account: MailAccount, threadId: string, reader: MailReader = mailReaderFor(db, account)): Promise<MailThread | null> {
  let thread: ThreadDetail;
  try {
    thread = await reader.getThread(threadId);
  } catch (error) {
    if (isMailNotFound(error)) return null;
    throw error;
  }
  return { thread, decisions: await threadDecisions(db, account.id, threadId, thread.messages.map((message) => message.id)) };
}

/** The caption on the batch that marks a conversation read when it is opened. Such batches are left out of "recent changes". */
export const OPENED_CAPTION = "Opened a conversation";
