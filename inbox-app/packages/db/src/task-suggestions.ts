import { randomUUID } from "node:crypto";
import { notifyText, type ModelUsage, type SuggestedTask } from "@app/core";
import { currentActor } from "./actor";
import type { Db, Queryable } from "./db";
import { enqueue } from "./queue";
import { EMPTY_TASK, insertTask, type TaskEmail, type TaskFields } from "./task-changes";
import { getTaskSettings, taskRefuse, type TaskResult } from "./task-store";

/** Suggestions the AI makes from received emails. Each waits here until a person takes it or turns it down. */

export const TASK_SUGGEST_JOB = "task-suggest";
export type TaskSuggestion = {
  id: string; messageId: string; threadId: string; emailFrom: string; emailSubject: string; title: string; quote: string; dueDay: string | null; dueWords: string | null;
  status: "open" | "accepted" | "dismissed"; taskId: string | null; decidedAt: Date | null; decidedBy: string | null; createdAt: Date;
};
const SELECT = "select s.*, coalesce(nullif(trim(u.name), ''), u.email) as decider from task_suggestions s left join users u on u.id = s.decided_by";
const toSuggestion = (row: any): TaskSuggestion => ({
  id: row.id, messageId: row.message_id, threadId: row.thread_id, emailFrom: row.email_from, emailSubject: row.email_subject, title: row.title, quote: row.quote, dueDay: row.due_day, dueWords: row.due_words,
  status: row.status, taskId: row.task_id, decidedAt: row.decided_at, decidedBy: row.decider ?? null, createdAt: row.created_at,
});

/** Put one received email in line to be looked at, if the user switched suggestions on. Each email is looked at once. */
export async function queueSuggestion(db: Db, accountId: string, messageId: string): Promise<boolean> {
  if (!(await getTaskSettings(db, accountId)).suggestions) return false;
  return db.tx(async (tx) => {
    const rows = await tx.query("insert into task_checks (mail_account_id, message_id) values ($1, $2) on conflict do nothing returning 1", [accountId, messageId]);
    if (rows.length === 0) return false;
    await enqueue(tx, { type: TASK_SUGGEST_JOB, key: `${TASK_SUGGEST_JOB}:${accountId}:${messageId}`, payload: { accountId, messageId }, maxAttempts: 3 });
    return true;
  });
}
export const suggestionWaiting = async (db: Queryable, accountId: string, messageId: string): Promise<boolean> =>
  (await db.query("select 1 from task_checks where mail_account_id = $1 and message_id = $2 and status = 'waiting'", [accountId, messageId])).length > 0;

export async function closeTaskCheck(db: Queryable, accountId: string, messageId: string, status: "skipped" | "failed", why: string): Promise<void> {
  await db.query("update task_checks set status = $3, why = $4 where mail_account_id = $1 and message_id = $2 and status = 'waiting'", [accountId, messageId, status, why.slice(0, 200)]);
}
/** Keep what was found, once, whatever happens to the job afterwards. */
export async function saveSuggestions(db: Db, accountId: string, email: TaskEmail, found: { tasks: SuggestedTask[]; dropped: number; usage?: ModelUsage }): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query("update task_checks set status = 'done', found = $3, dropped = $4, tokens_in = $5, tokens_out = $6, model = $7, email_from = $8, email_subject = $9 where mail_account_id = $1 and message_id = $2 and status = 'waiting' returning 1",
      [accountId, email.messageId, found.tasks.length, found.dropped, found.usage?.tokensIn ?? 0, found.usage?.tokensOut ?? 0, found.usage?.model ?? null, notifyText(email.from, 200), notifyText(email.subject, 300)]);
    if (rows.length === 0) return false;
    for (const [position, task] of found.tasks.entries()) {
      await tx.query("insert into task_suggestions (id, mail_account_id, message_id, thread_id, email_from, email_subject, position, title, quote, due_day, due_words) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict do nothing",
        [`tsg_${randomUUID()}`, accountId, email.messageId, email.threadId, notifyText(email.from, 200), notifyText(email.subject, 300), position, task.title, task.quote, task.dueDay, task.dueWords]);
    }
    return true;
  });
}

// An email that a rule or a person already made a task from needs no suggestion.
const USEFUL = "not exists (select 1 from tasks t where t.mail_account_id = s.mail_account_id and t.message_id = s.message_id and t.source in ('rule', 'person'))";
export async function listTaskSuggestions(db: Queryable, accountId: string, opts: { status?: "open" | "decided"; messageId?: string; limit?: number } = {}): Promise<TaskSuggestion[]> {
  const open = opts.status !== "decided";
  const rows = await db.query(`${SELECT} where s.mail_account_id = $1 and ($2::text is null or s.message_id = $2) and ${open ? `s.status = 'open' and ${USEFUL}` : "s.status <> 'open'"} order by ${open ? "s.created_at desc" : "s.decided_at desc"}, s.message_id, s.position limit $3`, [accountId, opts.messageId ?? null, opts.limit ?? 100]);
  return rows.map(toSuggestion);
}
export async function getTaskSuggestion(db: Queryable, accountId: string, id: string): Promise<TaskSuggestion | null> {
  const [row] = await db.query(`${SELECT} where s.id = $1 and s.mail_account_id = $2`, [id, accountId]);
  return row ? toSuggestion(row) : null;
}

/** A person takes a suggestion, as it is or with their own changes. Pressed twice, it makes one task and answers with that one. */
export async function acceptTaskSuggestion(db: Db, accountId: string, id: string, change: { fields?: TaskFields; steps?: string[] } = {}): Promise<TaskResult<{ id: string }>> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select * from task_suggestions where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return taskRefuse("That suggestion was not found.");
    if (row.status === "accepted") return row.task_id ? { ok: true as const, id: row.task_id as string } : taskRefuse("The task made from this suggestion was deleted.");
    const fields = change.fields ?? { ...EMPTY_TASK, title: row.title, dueDay: row.due_day };
    const made = await insertTask(tx, accountId, fields, { source: "suggestion", quote: row.quote, steps: change.steps, email: { messageId: row.message_id, threadId: row.thread_id, from: row.email_from, subject: row.email_subject } });
    if (!made.ok) return made;
    await tx.query("update task_suggestions set status = 'accepted', task_id = $2, decided_by = $3, decided_at = now() where id = $1", [id, made.id, currentActor()?.userId ?? null]);
    return { ok: true as const, id: made.id! };
  });
}
export async function dismissTaskSuggestion(db: Queryable, accountId: string, id: string): Promise<TaskResult> {
  const rows = await db.query("update task_suggestions set status = 'dismissed', decided_by = $3, decided_at = now() where id = $1 and mail_account_id = $2 and status = 'open' returning id", [id, accountId, currentActor()?.userId ?? null]);
  if (rows.length) return { ok: true };
  const now = await getTaskSuggestion(db, accountId, id);
  return !now ? taskRefuse("That suggestion was not found.") : now.status === "dismissed" ? { ok: true } : taskRefuse("A task was already made from this suggestion.");
}

export type SuggestionStats = { read: number; skipped: number; failed: number; dropped: number; tokens: number };
/** The last 30 days. */
export async function suggestionStats(db: Queryable, accountId: string): Promise<SuggestionStats> {
  const [row] = await db.query<SuggestionStats>(
    `select count(*) filter (where status = 'done')::int as read, count(*) filter (where status = 'skipped')::int as skipped, count(*) filter (where status = 'failed')::int as failed,
       coalesce(sum(dropped), 0)::int as dropped, coalesce(sum(tokens_in + tokens_out), 0)::int as tokens from task_checks where mail_account_id = $1 and created_at > now() - interval '30 days'`, [accountId]);
  return row!;
}
