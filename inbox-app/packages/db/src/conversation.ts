import { isAutoReply, type ConversationRecord, type ConversationSource, type FilledField, type HeldBack, type Message, type RecordedMatch, type ThreadEntry } from "@app/core";
import type { MailReader } from "@app/mail";
import { CANCELLED_BY_USER } from "./commands";
import type { Queryable } from "./db";

/** What the app has on record about a conversation, for the rule engine and the screens that explain it. */

export const SENT_BY_OWNER = "Sent by the account owner";
const OUTBOUND = `(d.status = 'skipped' and d.rule_name is null and d.reason = '${SENT_BY_OWNER}')`;
const CANCELLED = `(a.status = 'cancelled' and a.policy_reason = '${CANCELLED_BY_USER}')`;

/**
 * Of these sent emails, the ones a rule sent on its own, or that forward mail
 * to somebody else: neither is the user writing in the conversation. A reply
 * the user approved is.
 */
export async function sentByRules(db: Queryable, accountId: string, messageIds: string[]): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await db.query<{ id: string }>(
    `select a.result->>'messageId' as id from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.tier = 2 and a.result->>'messageId' = any($2) and (a.type <> 'reply' or not a.asked)`,
    [accountId, messageIds],
  );
  return new Set(rows.map((row) => row.id));
}

/** The app's records of the other emails in a message's conversation. One query, served by an index. */
export async function conversationRecords(db: Queryable, accountId: string, message: Pick<Message, "id" | "threadId">): Promise<ConversationRecord[]> {
  if (!message.threadId) return [];
  const rows = await db.query(
    `select d.message_id, d.received_at, d.created_at, d.subject, ${OUTBOUND} as outbound, d.auto_sent,
       not (d.status = 'skipped' and d.rule_name is null) as judged,
       coalesce((
         select jsonb_agg(jsonb_build_object('ruleId', m.rule_id, 'source', m.source, 'origin', m.origin, 'reason', m.reason, 'confidence', m.confidence,
           'ruleChanged', exists (select 1 from rule_versions v where v.mail_account_id = d.mail_account_id and v.rule_id = m.rule_id
                                  and v.change in ('edited', 'restored') and v.created_at > coalesce(d.reprocessed_at, d.created_at))) order by m.position)
         from decision_matches m where m.decision_id = d.id), '[]') as matches,
       array(select distinct a.rule_id from actions_log a where a.decision_id = d.id and a.rule_id is not null and (a.status in ('rejected', 'undone') or ${CANCELLED}
         or (a.status = 'applied' and exists (select 1 from jobs j where j.key = 'undo:' || a.id))
         or exists (select 1 from learning_items i join mailbox_changes c on c.item_id = i.id and c.counts where i.mail_account_id = $1 and i.kind = 'rule' and i.exclude and i.rule_id = a.rule_id and c.message_id = d.message_id))) as corrected,
       array(select distinct a.rule_id from actions_log a where a.decision_id = d.id and a.rule_id is not null and a.type in ('reply', 'draft_reply')
         and (a.status not in ('skipped', 'failed', 'cancelled') or ${CANCELLED})) as answered
     from decisions d where d.mail_account_id = $1 and d.thread_id = $2 and d.message_id <> $3
     order by coalesce(d.received_at, d.created_at), d.id`,
    [accountId, message.threadId, message.id],
  );
  const byRules = await sentByRules(db, accountId, rows.filter((row) => row.outbound).map((row) => row.message_id));
  return rows.map((row) => ({
    messageId: row.message_id, receivedAt: row.received_at, recordedAt: row.created_at, subject: row.subject, outbound: row.outbound,
    byUser: row.outbound && !row.auto_sent && !byRules.has(row.message_id), judged: row.judged,
    matches: row.matches as RecordedMatch[], correctedRules: row.corrected, answeredRules: row.answered,
  }));
}

/** The thread as the mailbox has it, with who wrote each email. */
export async function threadEntries(db: Queryable, accountId: string, messages: Message[]): Promise<ThreadEntry[]> {
  const byRules = await sentByRules(db, accountId, messages.filter((message) => message.isOutbound).map((message) => message.id));
  return messages.map((message) => ({ id: message.id, at: message.receivedAt, byUser: message.isOutbound && !isAutoReply(message) && !byRules.has(message.id) }));
}

/**
 * What the engine may ask about one email's conversation. Each part is read at
 * most once, and the mailbox only when the records leave a question open.
 * With `retry`, a mailbox that cannot be read is an error, so the job tries
 * again; without it the answer is "not known", and rules that depend on it
 * stay out.
 */
export function conversationSource(db: Queryable, accountId: string, message: Message, mail: Pick<MailReader, "getThread">, options: { retry?: boolean } = {}): ConversationSource {
  let records: Promise<ConversationRecord[]> | undefined;
  let thread: Promise<ThreadEntry[] | null> | undefined;
  const read = async () => {
    if (!message.threadId) return null;
    let found;
    try {
      found = await mail.getThread(message.threadId);
    } catch (error) {
      if (options.retry) throw error;
      console.error("[conversation]", error instanceof Error ? error.message : error);
      return null;
    }
    return threadEntries(db, accountId, found.messages);
  };
  return { records: () => (records ??= conversationRecords(db, accountId, message)), thread: () => (thread ??= read()) };
}

/** Has this rule answered in the conversation, on another email? Checked again in the transaction that records an answer. */
export async function ruleAnsweredThread(tx: Queryable, accountId: string, message: Pick<Message, "id" | "threadId">, ruleId: string): Promise<boolean> {
  const rows = await tx.query(
    `select 1 from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and d.thread_id = $2 and d.message_id <> $3 and a.rule_id = $4 and a.type in ('reply', 'draft_reply')
       and (a.status not in ('skipped', 'failed', 'cancelled') or ${CANCELLED}) limit 1`,
    [accountId, message.threadId, message.id, ruleId],
  );
  return rows.length > 0;
}

export type ConversationAction = {
  id: string; type: string; params: Record<string, string>; status: string; reason: string; error: string | null; ruleName: string | null; filled: FilledField[] | null;
};
export type ConversationStep = {
  decisionId: string;
  messageId: string;
  at: Date;
  fromEmail: string;
  subject: string;
  status: string;
  reason: string;
  outbound: boolean;
  /** For an outbound email: "you", "a rule" or "an automatic reply". */
  sentBy: "you" | "a rule" | "an automatic reply" | null;
  matches: { ruleId: string | null; ruleName: string; source: string; origin: string | null; reason: string; confidence: number | null }[];
  heldBack: HeldBack[];
  actions: ConversationAction[];
};

/** Everything rules decided in one conversation, oldest first. Null when the account has no record of it. */
export async function conversationHistory(db: Queryable, accountId: string, threadId: string): Promise<ConversationStep[] | null> {
  const rows = await db.query(
    `select d.id, d.message_id, coalesce(d.received_at, d.created_at) as at, d.from_email, d.subject, d.status, d.reason, d.held_back, d.auto_sent, ${OUTBOUND} as outbound,
       coalesce((select jsonb_agg(jsonb_build_object('ruleId', m.rule_id, 'ruleName', m.rule_name, 'source', m.source, 'origin', m.origin, 'reason', m.reason, 'confidence', m.confidence) order by m.position)
                 from decision_matches m where m.decision_id = d.id), '[]') as matches,
       coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'type', a.type, 'params', a.params, 'status', a.status, 'reason', a.policy_reason, 'error', a.error, 'ruleName', a.rule_name, 'filled', a.filled) order by a.position)
                 from actions_log a where a.decision_id = d.id), '[]') as actions
     from decisions d where d.mail_account_id = $1 and d.thread_id = $2 order by at, d.id limit 500`,
    [accountId, threadId],
  );
  if (rows.length === 0) return null;
  const byRules = await sentByRules(db, accountId, rows.filter((row) => row.outbound).map((row) => row.message_id));
  return rows.map((row) => ({
    decisionId: row.id, messageId: row.message_id, at: row.at, fromEmail: row.from_email, subject: row.subject, status: row.status, reason: row.reason, outbound: row.outbound,
    sentBy: !row.outbound ? null : row.auto_sent ? "an automatic reply" : byRules.has(row.message_id) ? "a rule" : "you",
    matches: row.matches, heldBack: row.held_back ?? [], actions: row.actions,
  }));
}
