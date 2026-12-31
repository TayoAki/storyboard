import { randomUUID } from "node:crypto";
import type { Rule } from "@app/core";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";

/** A rule as the rules API accepts it. */
export type RuleDraft = Omit<Rule, "id" | "position">;
export type RuleProposal = { rule: RuleDraft; explanation: string; unsure: string[] };

export type RuleDraftRow = {
  id: string;
  request: string;
  feedback: string | null;
  previous_id: string | null;
  status: "working" | "ready" | "failed";
  proposal: RuleProposal | null;
  error: string | null;
  outcome: "accepted" | "discarded" | null;
  created_at: Date;
};

export type ProposalPayload =
  | { kind: "create_rule"; proposal: RuleProposal }
  | { kind: "set_rule_enabled"; ruleId: string; ruleName: string; enabled: boolean }
  | { kind: "adjust_rule"; ruleId: string; ruleName: string; proposal: RuleProposal };
export type AssistantProposalRow = { id: string; message_id: string; kind: ProposalPayload["kind"]; payload: ProposalPayload; status: "open" | "accepted" | "dismissed"; rule_id: string | null };
export type AnswerFact = { ref: string; kind: "email" | "rule"; title: string; detail: string; at?: string };
export type AssistantMessageRow = {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  status: "working" | "done" | "failed";
  facts: AnswerFact[];
  notes: string[];
  error: string | null;
  created_at: Date;
  proposals: AssistantProposalRow[];
};
export type AssistantThreadRow = { id: string; title: string; created_at: Date; updated_at: Date };

export const DRAFT_JOB = "assistant-draft-rule";
export const CHAT_JOB = "assistant-chat-reply";
/** Model calls one account may start per day from the assistant screens. */
export const ASSISTANT_DAILY_LIMIT = 200;

export async function assistantCallsToday(db: Queryable, accountId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select (select count(*) from rule_drafts where mail_account_id = $1 and created_at > now() - interval '1 day')::int
          + (select count(*) from assistant_messages m join assistant_threads t on t.id = m.thread_id
             where t.mail_account_id = $1 and m.role = 'assistant' and m.created_at > now() - interval '1 day')::int as n`,
    [accountId],
  );
  return row?.n ?? 0;
}

/** Store a drafting request and queue the model call, in one transaction. */
export async function createRuleDraft(db: Db, accountId: string, input: { request: string; feedback?: string | null; previousId?: string | null }): Promise<string> {
  const id = `draft_${randomUUID()}`;
  await db.tx(async (tx) => {
    await tx.query("insert into rule_drafts (id, mail_account_id, request, feedback, previous_id) values ($1,$2,$3,$4,$5)", [
      id, accountId, input.request, input.feedback ?? null, input.previousId ?? null,
    ]);
    await enqueue(tx, { type: DRAFT_JOB, key: `${DRAFT_JOB}:${id}`, payload: { draftId: id }, maxAttempts: 1 });
  });
  return id;
}

export async function getRuleDraft(db: Queryable, accountId: string, id: string): Promise<RuleDraftRow | null> {
  const rows = await db.query<RuleDraftRow>(
    "select id, request, feedback, previous_id, status, proposal, error, outcome, created_at from rule_drafts where id = $1 and mail_account_id = $2",
    [id, accountId],
  );
  return rows[0] ?? null;
}

export async function finishRuleDraft(
  db: Queryable,
  id: string,
  result: { proposal: RuleProposal; usage?: { model: string; tokensIn: number; tokensOut: number } } | { error: string },
): Promise<void> {
  if ("error" in result) {
    await db.query("update rule_drafts set status = 'failed', error = $2, finished_at = now() where id = $1 and status = 'working'", [id, result.error]);
    return;
  }
  await db.query(
    "update rule_drafts set status = 'ready', proposal = $2, model = $3, tokens_in = $4, tokens_out = $5, finished_at = now() where id = $1 and status = 'working'",
    [id, JSON.stringify(result.proposal), result.usage?.model ?? null, result.usage?.tokensIn ?? 0, result.usage?.tokensOut ?? 0],
  );
}

export async function setRuleDraftOutcome(db: Queryable, accountId: string, id: string, outcome: "accepted" | "discarded", ruleId?: string | null): Promise<boolean> {
  const rows = await db.query("update rule_drafts set outcome = $3, rule_id = $4 where id = $1 and mail_account_id = $2 and status = 'ready' returning id", [
    id, accountId, outcome, ruleId ?? null,
  ]);
  return rows.length > 0;
}

export async function listThreads(db: Queryable, accountId: string): Promise<AssistantThreadRow[]> {
  return db.query<AssistantThreadRow>("select id, title, created_at, updated_at from assistant_threads where mail_account_id = $1 order by updated_at desc limit 100", [accountId]);
}

export async function getThread(db: Queryable, accountId: string, id: string): Promise<AssistantThreadRow | null> {
  return (await db.query<AssistantThreadRow>("select id, title, created_at, updated_at from assistant_threads where id = $1 and mail_account_id = $2", [id, accountId]))[0] ?? null;
}

export async function renameThread(db: Queryable, accountId: string, id: string, title: string): Promise<boolean> {
  return (await db.query("update assistant_threads set title = $3 where id = $1 and mail_account_id = $2 returning id", [id, accountId, title])).length > 0;
}

export async function deleteThread(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from assistant_threads where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

export const threadTitleFrom = (message: string): string => {
  const line = message.trim().split("\n")[0]!.replace(/\s+/g, " ");
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line || "New conversation";
};

/**
 * Add the user's message and an empty "working" assistant message, and queue the
 * reply. With no threadId a new conversation is started. Returns null when the
 * thread is not the account's, and "busy" while an earlier reply is still being written.
 */
export async function postChatMessage(
  db: Db,
  accountId: string,
  input: { threadId?: string | null; content: string },
): Promise<{ threadId: string; userMessageId: string; replyId: string } | "busy" | null> {
  return db.tx(async (tx) => {
    let threadId = input.threadId ?? null;
    if (threadId) {
      const owned = await tx.query("select id from assistant_threads where id = $1 and mail_account_id = $2 for update", [threadId, accountId]);
      if (!owned.length) return null;
      const working = await tx.query("select 1 from assistant_messages where thread_id = $1 and status = 'working'", [threadId]);
      if (working.length) return "busy";
      await tx.query("update assistant_threads set updated_at = now() where id = $1", [threadId]);
    } else {
      threadId = `thread_${randomUUID()}`;
      await tx.query("insert into assistant_threads (id, mail_account_id, title) values ($1,$2,$3)", [threadId, accountId, threadTitleFrom(input.content)]);
    }
    const userMessageId = `msg_${randomUUID()}`;
    const replyId = `msg_${randomUUID()}`;
    await tx.query("insert into assistant_messages (id, thread_id, role, content, created_at) values ($1,$2,'user',$3, clock_timestamp())", [userMessageId, threadId, input.content]);
    await tx.query("insert into assistant_messages (id, thread_id, role, status, created_at) values ($1,$2,'assistant','working', clock_timestamp())", [replyId, threadId]);
    await enqueue(tx, { type: CHAT_JOB, key: `${CHAT_JOB}:${replyId}`, payload: { messageId: replyId }, maxAttempts: 1 });
    return { threadId, userMessageId, replyId };
  });
}

export async function listMessages(db: Queryable, threadId: string): Promise<AssistantMessageRow[]> {
  const messages = await db.query<AssistantMessageRow>(
    "select id, thread_id, role, content, status, facts, notes, error, created_at from assistant_messages where thread_id = $1 order by created_at, id",
    [threadId],
  );
  const proposals = messages.length
    ? await db.query<AssistantProposalRow>(
        "select id, message_id, kind, payload, status, rule_id from assistant_proposals where message_id = any($1) order by position",
        [messages.map((message) => message.id)],
      )
    : [];
  return messages.map((message) => ({ ...message, proposals: proposals.filter((proposal) => proposal.message_id === message.id) }));
}

/** The assistant message a reply job is for, with its thread's account. Null when it is gone or already written. */
export async function getPendingReply(db: Queryable, messageId: string): Promise<{ id: string; thread_id: string; mail_account_id: string } | null> {
  const rows = await db.query(
    `select m.id, m.thread_id, t.mail_account_id from assistant_messages m join assistant_threads t on t.id = m.thread_id
     where m.id = $1 and m.role = 'assistant' and m.status = 'working'`,
    [messageId],
  );
  return rows[0] ?? null;
}

export async function finishReply(
  db: Db,
  messageId: string,
  result:
    | { content: string; facts: AnswerFact[]; notes: string[]; proposals: ProposalPayload[]; usage?: { model: string; tokensIn: number; tokensOut: number } }
    | { error: string },
): Promise<void> {
  await db.tx(async (tx) => {
    if ("error" in result) {
      await tx.query("update assistant_messages set status = 'failed', error = $2 where id = $1 and status = 'working'", [messageId, result.error]);
      return;
    }
    const updated = await tx.query(
      `update assistant_messages set status = 'done', content = $2, facts = $3, notes = $4, model = $5, tokens_in = $6, tokens_out = $7
       where id = $1 and status = 'working' returning thread_id`,
      [messageId, result.content, JSON.stringify(result.facts), JSON.stringify(result.notes), result.usage?.model ?? null, result.usage?.tokensIn ?? 0, result.usage?.tokensOut ?? 0],
    );
    if (!updated.length) return;
    for (const [position, payload] of result.proposals.entries()) {
      await tx.query("insert into assistant_proposals (id, message_id, position, kind, payload) values ($1,$2,$3,$4,$5)", [
        `prop_${randomUUID()}`, messageId, position, payload.kind, JSON.stringify(payload),
      ]);
    }
    await tx.query("update assistant_threads set updated_at = now() where id = $1", [updated[0].thread_id]);
  });
}

/** Record what the user decided about a suggestion. The change itself goes through the rules API, not through here. */
export async function decideProposal(db: Queryable, accountId: string, id: string, status: "accepted" | "dismissed", ruleId?: string | null): Promise<boolean> {
  const rows = await db.query(
    `update assistant_proposals p set status = $3, rule_id = $4, decided_at = now()
     from assistant_messages m join assistant_threads t on t.id = m.thread_id
     where p.id = $1 and p.message_id = m.id and t.mail_account_id = $2 and p.status = 'open' returning p.id`,
    [id, accountId, status, ruleId ?? null],
  );
  return rows.length > 0;
}
