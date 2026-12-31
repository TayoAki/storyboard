import { localDay, type TaskPriority, type TaskReminder, type TaskStatus } from "@app/core";
import { currentActor } from "./actor";
import type { Queryable } from "./db";
import { enqueue } from "./queue";
import { getAccountSettings } from "./settings";

/** Reading tasks, and the small pieces every change to them uses. A task belongs to the mailbox; who does it is a detail of the task. */

export type TaskResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export const taskRefuse = (error: string): { ok: false; error: string } => ({ ok: false, error });
export const NO_TASK = "That task was not found.";

export type TaskSource = "person" | "rule" | "suggestion" | "repeat" | "template" | "sample";
export type Task = {
  id: string; title: string; notes: string; status: TaskStatus; priority: TaskPriority;
  projectId: string | null; projectName: string | null; projectColor: number | null;
  assigneeId: string | null; assigneeName: string | null; /** Whose it was, when they left the mailbox. */ wasWith: string | null;
  dueDay: string | null; dueTime: string | null; planDay: string | null; minutes: number | null;
  remind: TaskReminder; remindDay: string | null; remindTime: string | null; remindAt: Date | null; /** The reminder went out. */ reminded: boolean;
  repeat: string | null; repeatStart: string | null; repeatDay: string | null; nextMade: boolean;
  messageId: string | null; threadId: string | null; emailFrom: string | null; emailSubject: string | null; quote: string | null;
  source: TaskSource; ruleName: string | null; createdBy: string | null; createdAt: Date; updatedAt: Date; touched: boolean;
  doneAt: Date | null; doneBy: string | null; skipped: boolean; archivedAt: Date | null; steps: number; stepsDone: number;
};

const person = (alias: string) => `coalesce(nullif(trim(${alias}.name), ''), ${alias}.email)`;
const FROM = "from tasks t left join task_projects p on p.id = t.project_id left join users a on a.id = t.assignee_id left join users c on c.id = t.created_by left join users d on d.id = t.done_by";
const SELECT = `select t.*, p.name as project_name, p.color as project_color, ${person("a")} as assignee_name, ${person("c")} as creator_name, ${person("d")} as done_name,
    (select count(*)::int from task_steps s where s.task_id = t.id) as steps, (select count(*)::int from task_steps s where s.task_id = t.id and s.done) as steps_done ${FROM}`;

export const toTask = (row: any): Task => ({
  id: row.id, title: row.title, notes: row.notes, status: row.status, priority: row.priority, projectId: row.project_id, projectName: row.project_name ?? null, projectColor: row.project_color ?? null,
  assigneeId: row.assignee_id, assigneeName: row.assignee_name ?? null, wasWith: row.was_with, dueDay: row.due_day, dueTime: row.due_time, planDay: row.plan_day, minutes: row.minutes,
  remind: row.remind, remindDay: row.remind_day, remindTime: row.remind_time, remindAt: row.remind_at, reminded: row.remind_at !== null && row.reminded_for?.getTime() === row.remind_at.getTime(),
  repeat: row.repeat_rule, repeatStart: row.repeat_start, repeatDay: row.repeat_day, nextMade: row.next_made_at !== null,
  messageId: row.message_id, threadId: row.thread_id, emailFrom: row.email_from, emailSubject: row.email_subject, quote: row.quote,
  source: row.source, ruleName: row.rule_name, createdBy: row.creator_name ?? null, createdAt: row.created_at, updatedAt: row.updated_at, touched: row.touched_at !== null,
  doneAt: row.done_at, doneBy: row.done_name ?? null, skipped: row.skipped, archivedAt: row.archived_at, steps: row.steps ?? 0, stepsDone: row.steps_done ?? 0,
});

export async function getTask(db: Queryable, accountId: string, id: string): Promise<Task | null> {
  const [row] = await db.query(`${SELECT} where t.id = $1 and t.mail_account_id = $2`, [id, accountId]);
  return row ? toTask(row) : null;
}

export type TaskFilter = {
  /** open: not done. done: finished and not put away. archived: put away. all: everything. */
  view?: "open" | "done" | "archived" | "all";
  status?: TaskStatus; priority?: TaskPriority;
  /** An id, or "none". */ project?: string; assignee?: string;
  q?: string; repeating?: boolean;
  /** Due on or before this date, or planned for it or earlier. */ forDay?: string;
  /** Due after this date. */ dueAfter?: string; dueBefore?: string; noDate?: boolean;
  planFrom?: string; planTo?: string; noPlan?: boolean;
  messageId?: string; threadId?: string;
  limit?: number; offset?: number;
};
const like = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;

export async function listTasks(db: Queryable, accountId: string, filter: TaskFilter = {}): Promise<{ items: Task[]; total: number }> {
  const where = ["t.mail_account_id = $1"];
  const values: unknown[] = [accountId];
  const add = (text: string, value: unknown) => { values.push(value); where.push(text.replaceAll("?", `$${values.length}`)); };
  const view = filter.view ?? "open";
  if (view === "open") where.push("t.status <> 'done'");
  if (view === "done") where.push("t.status = 'done' and t.archived_at is null");
  if (view === "archived") where.push("t.archived_at is not null");
  if (filter.status) add("t.status = ?", filter.status);
  if (filter.priority) add("t.priority = ?", filter.priority);
  if (filter.project === "none") where.push("t.project_id is null"); else if (filter.project) add("t.project_id = ?", filter.project);
  if (filter.assignee === "none") where.push("t.assignee_id is null"); else if (filter.assignee) add("t.assignee_id = ?", filter.assignee);
  if (filter.repeating) where.push("t.repeat_rule is not null");
  if (filter.forDay) add("(t.due_day <= ? or t.plan_day <= ?)", filter.forDay);
  if (filter.dueAfter) add("t.due_day > ?", filter.dueAfter);
  if (filter.dueBefore) add("t.due_day <= ?", filter.dueBefore);
  if (filter.noDate) where.push("t.due_day is null");
  if (filter.planFrom) add("t.plan_day >= ?", filter.planFrom);
  if (filter.planTo) add("t.plan_day <= ?", filter.planTo);
  if (filter.noPlan) where.push("t.plan_day is null");
  if (filter.messageId) add("t.message_id = ?", filter.messageId);
  if (filter.threadId) add("t.thread_id = ?", filter.threadId);
  for (const word of (filter.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
    add("(lower(t.title) like ? or lower(t.notes) like ? or lower(coalesce(t.email_from, '')) like ? or lower(coalesce(t.email_subject, '')) like ? or exists (select 1 from task_steps w where w.task_id = t.id and lower(w.text) like ?))", like(word));
  }
  const text = where.join(" and ");
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from tasks t where ${text}`, values);
  const order = view === "done" || view === "archived" ? "t.done_at desc, t.id" : "(t.status = 'done'), t.due_day nulls last, t.due_time nulls last, array_position(array['high','normal','low'], t.priority), t.created_at, t.id";
  const rows = await db.query(`${SELECT} where ${text} order by ${order} limit $${values.length + 1} offset $${values.length + 2}`, [...values, Math.max(1, Math.min(500, filter.limit ?? 200)), Math.max(0, filter.offset ?? 0)]);
  return { items: rows.map(toTask), total: count!.n };
}

export type TaskStep = { id: string; text: string; done: boolean };
export async function listTaskSteps(db: Queryable, accountId: string, taskId: string): Promise<TaskStep[]> {
  return db.query<TaskStep>("select s.id, s.text, s.done from task_steps s join tasks t on t.id = s.task_id where s.task_id = $1 and t.mail_account_id = $2 order by s.position, s.id", [taskId, accountId]);
}

export type TaskEvent = { id: string; kind: string; actorName: string | null; detail: string | null; at: Date };
export async function listTaskEvents(db: Queryable, accountId: string, taskId: string): Promise<TaskEvent[]> {
  const rows = await db.query("select * from task_events where task_id = $1 and mail_account_id = $2 order by id desc limit 200", [taskId, accountId]);
  return rows.map((row) => ({ id: String(row.id), kind: row.kind, actorName: row.actor_name, detail: row.detail, at: row.at }));
}
export async function recordTaskEvent(db: Queryable, accountId: string, taskId: string, kind: string, detail?: string | null, /** Whose name `detail` is. */ aboutId?: string | null): Promise<void> {
  await db.query("insert into task_events (mail_account_id, task_id, kind, actor_name, detail, actor_id, about_id) values ($1, $2, $3, $4, $5, $6, $7)", [accountId, taskId, kind, currentActor()?.name ?? null, detail?.slice(0, 500) ?? null, currentActor()?.userId ?? null, aboutId ?? null]);
}

// ---- settings and today ----

export type TaskSettings = { suggestions: boolean; channelId: string | null; remindTime: string };
export async function getTaskSettings(db: Queryable, accountId: string): Promise<TaskSettings> {
  const [row] = await db.query("select * from task_settings where mail_account_id = $1", [accountId]);
  return { suggestions: row?.suggestions ?? false, channelId: row?.channel_id ?? null, remindTime: row?.remind_time ?? "09:00" };
}
/** The mailbox's zone and the date there now. */
export async function taskClock(db: Queryable, accountId: string, now = new Date()): Promise<{ zone: string; today: string }> {
  const { timezone } = await getAccountSettings(db, accountId);
  return { zone: timezone, today: localDay(now, timezone) };
}

/** Who may be given a task: anyone in the mailbox who may work on mail. Holds their membership still until the transaction ends. */
export async function canHoldTask(tx: Queryable, accountId: string, userId: string): Promise<boolean> {
  return (await tx.query("select 1 from mailbox_members where mailbox_id = $1 and user_id = $2 and role in ('member', 'admin', 'owner') for share", [accountId, userId])).length > 0;
}

// ---- reminders ----

export const TASK_REMIND_JOB = "task-remind";
export async function queueReminder(tx: Queryable, accountId: string, taskId: string, at: Date): Promise<void> {
  await enqueue(tx, { type: TASK_REMIND_JOB, key: `${TASK_REMIND_JOB}:${taskId}:${at.getTime()}`, payload: { accountId, taskId }, runAt: at });
}
export const reminderKey = (taskId: string, at: Date) => `task:${taskId}:${at.getTime()}`;
/** A reminder that is held (quiet hours, a paused channel) has no point once the task is done, moved or gone. */
export async function dropHeldReminders(tx: Queryable, accountId: string, taskId: string, why: string): Promise<void> {
  await tx.query("update notifications set status = 'cancelled', hold_reason = $3, finished_at = now() where mail_account_id = $1 and status = 'queued' and starts_with(dedupe_key, $2)", [accountId, `task:${taskId}:`, why]);
}
