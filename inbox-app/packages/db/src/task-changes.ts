import { randomUUID } from "node:crypto";
import { isClockTime, isRealDay, nextTaskDay, notifyText, reminderInstant, reminderProblem, repeatProblem, TASK_PRIORITIES, TASK_REMINDERS, TASK_STATUS_LABEL, TASK_STATUSES, type TaskPriority, type TaskReminder, type TaskStatus } from "@app/core";
import { currentActor } from "./actor";
import type { Db, Queryable } from "./db";
import { canHoldTask, dropHeldReminders, getTaskSettings, NO_TASK, queueReminder, recordTaskEvent, taskClock, taskRefuse, type TaskResult, type TaskSource } from "./task-store";

/** Making, changing, finishing and deleting tasks. Every change is one transaction that first takes the task's row, so two presses happen one after the other. */

export type TaskFields = {
  title: string; notes: string; priority: TaskPriority; projectId: string | null; assigneeId: string | null;
  dueDay: string | null; dueTime: string | null; planDay: string | null; minutes: number | null;
  remind: TaskReminder; remindDay: string | null; remindTime: string | null; repeat: string | null;
};
export const EMPTY_TASK: TaskFields = { title: "", notes: "", priority: "normal", projectId: null, assigneeId: null, dueDay: null, dueTime: null, planDay: null, minutes: null, remind: "none", remindDay: null, remindTime: null, repeat: null };
/** The email a task is about, as read from the mailbox by the server. */
export type TaskEmail = { messageId: string; threadId: string; from: string; subject: string };
export const MAX_TASK_STEPS = 50;
const MAX_NOTES = 10_000;

const cleanStep = (text: string) => notifyText(text, 200);
function fieldsProblem(fields: TaskFields): string | null {
  if (!fields.title) return "Give the task a title.";
  if (fields.title.length > 200) return "Keep the title under 200 characters.";
  if (fields.notes.length > MAX_NOTES) return "Keep the notes under 10,000 characters.";
  if (!TASK_PRIORITIES.includes(fields.priority)) return "Choose a priority.";
  if (fields.dueDay !== null && !isRealDay(fields.dueDay)) return "The due date is not a date.";
  if (fields.planDay !== null && !isRealDay(fields.planDay)) return "The planned day is not a date.";
  if (fields.dueTime !== null && !isClockTime(fields.dueTime)) return "The due time is not a time.";
  if (fields.dueTime !== null && !fields.dueDay) return "A due time needs a due date.";
  if (fields.minutes !== null && !(Number.isInteger(fields.minutes) && fields.minutes >= 1 && fields.minutes <= 6000)) return "The time it takes must be between 1 and 6,000 minutes.";
  if (!TASK_REMINDERS.includes(fields.remind)) return "Choose a reminder.";
  if (fields.repeat !== null) {
    if (!fields.dueDay) return "A repeating task needs a due date to start from.";
    if (fields.remind === "custom") return "A repeating task needs a reminder that goes by its due date.";
    const problem = repeatProblem(fields.repeat);
    if (problem) return problem;
  }
  return reminderProblem(fields);
}
async function linksProblem(tx: Queryable, accountId: string, fields: TaskFields, before?: { project_id: string | null; assignee_id: string | null }): Promise<string | null> {
  if (fields.projectId && fields.projectId !== before?.project_id && !(await tx.query("select 1 from task_projects where id = $1 and mail_account_id = $2 for share", [fields.projectId, accountId])).length) return "That project was not found.";
  if (fields.assigneeId && fields.assigneeId !== before?.assignee_id && !(await canHoldTask(tx, accountId, fields.assigneeId))) return "Choose someone in the team who can work on mail.";
  return null;
}
const tidy = (fields: TaskFields): TaskFields => ({
  ...fields, title: notifyText(fields.title, 1000), notes: fields.notes.replace(/\r\n?/g, "\n").trim(), dueTime: fields.dueDay ? fields.dueTime : null,
  ...(fields.remind === "custom" ? {} : { remindDay: null, remindTime: null }),
});

/**
 * Work out the reminder again and set its alarm. A time that has already
 * passed when the reminder is set is not sent late: the person sees that on
 * the form. One that passes while the worker is down is sent when it is back.
 */
async function setReminder(tx: Queryable, accountId: string, taskId: string, fields: TaskFields, now: Date): Promise<void> {
  const [{ zone }, { remindTime }] = [await taskClock(tx, accountId, now), await getTaskSettings(tx, accountId)];
  const at = reminderInstant(fields, zone, remindTime);
  const [before] = await tx.query<{ remind_at: Date | null }>("select remind_at from tasks where id = $1", [taskId]);
  if ((before?.remind_at?.getTime() ?? null) === (at?.getTime() ?? null)) return;
  await dropHeldReminders(tx, accountId, taskId, "The task was changed");
  const past = at !== null && at <= now;
  await tx.query("update tasks set remind_at = $2::timestamptz, reminded_for = case when $3 then $2::timestamptz end where id = $1", [taskId, at, past]);
  if (at && !past) await queueReminder(tx, accountId, taskId, at);
}

export type NewTask = {
  source: TaskSource; email?: TaskEmail | null; quote?: string | null; steps?: string[];
  actionId?: string | null; ruleName?: string | null;
  series?: { start: string; day: string; of: string | null } | null; now?: Date;
};
/** Insert one task. Returns null when it exists already: the same rule action, the same email through a rule, or the same repeat. */
export async function insertTask(tx: Queryable, accountId: string, given: TaskFields, extra: NewTask): Promise<TaskResult<{ id: string | null }>> {
  const fields = tidy(given);
  const problem = fieldsProblem(fields) ?? (await linksProblem(tx, accountId, fields));
  if (problem) return taskRefuse(problem);
  const id = `tsk_${randomUUID()}`;
  const series = extra.series ?? (fields.repeat ? { start: fields.dueDay!, day: fields.dueDay!, of: null } : null);
  const { email } = extra;
  const rows = await tx.query(
    `insert into tasks (id, mail_account_id, title, notes, priority, project_id, assignee_id, due_day, due_time, plan_day, minutes, remind, remind_day, remind_time, repeat_rule, repeat_start, repeat_day, repeat_of,
       message_id, thread_id, email_from, email_subject, quote, source, action_id, rule_name, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27) on conflict do nothing returning id`,
    [id, accountId, fields.title, fields.notes, fields.priority, fields.projectId, fields.assigneeId, fields.dueDay, fields.dueTime, fields.planDay, fields.minutes, fields.remind, fields.remindDay, fields.remindTime,
      fields.repeat, series?.start ?? null, series?.day ?? null, series?.of ?? null, email?.messageId ?? null, email?.threadId ?? null, email ? notifyText(email.from, 200) : null, email ? notifyText(email.subject, 300) : null,
      extra.quote ?? null, extra.source, extra.actionId ?? null, extra.ruleName ?? null, currentActor()?.userId ?? null],
  );
  if (rows.length === 0) return { ok: true, id: null };
  const steps = (extra.steps ?? []).map(cleanStep).filter(Boolean).slice(0, MAX_TASK_STEPS);
  for (const [position, text] of steps.entries()) await tx.query("insert into task_steps (id, task_id, position, text) values ($1, $2, $3, $4)", [`tst_${randomUUID()}`, id, position, text]);
  await recordTaskEvent(tx, accountId, id, "made", extra.ruleName ?? null);
  await setReminder(tx, accountId, id, fields, extra.now ?? new Date());
  return { ok: true, id };
}

export async function createTask(db: Db, accountId: string, fields: TaskFields, extra: { email?: TaskEmail | null; steps?: string[]; source?: TaskSource; now?: Date } = {}): Promise<TaskResult<{ id: string }>> {
  return db.tx(async (tx) => {
    const made = await insertTask(tx, accountId, fields, { source: "person", ...extra });
    return made.ok ? { ok: true as const, id: made.id! } : made;
  });
}

const lockTask = async (tx: Queryable, accountId: string, id: string): Promise<any | null> => (await tx.query("select * from tasks where id = $1 and mail_account_id = $2 for update", [id, accountId]))[0] ?? null;
const fieldsOf = (row: any): TaskFields => ({
  title: row.title, notes: row.notes, priority: row.priority, projectId: row.project_id, assigneeId: row.assignee_id, dueDay: row.due_day, dueTime: row.due_time, planDay: row.plan_day, minutes: row.minutes,
  remind: row.remind, remindDay: row.remind_day, remindTime: row.remind_time, repeat: row.repeat_rule,
});
const FIELD_WORDS: Record<keyof TaskFields, string> = {
  title: "title", notes: "notes", priority: "priority", projectId: "project", assigneeId: "person", dueDay: "due date", dueTime: "due time", planDay: "planned day", minutes: "time it takes", remind: "reminder", remindDay: "reminder", remindTime: "reminder", repeat: "repeat",
};

/** Change some fields. What is left out stays. In a repeating task, a new due date moves this one only; everything else also holds for the ones after it. */
export async function changeTask(db: Db, accountId: string, id: string, patch: Partial<TaskFields>, now = new Date()): Promise<TaskResult> {
  return db.tx(async (tx) => {
    const row = await lockTask(tx, accountId, id);
    if (!row) return taskRefuse(NO_TASK);
    const before = fieldsOf(row);
    const given = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<TaskFields>;
    // Without a due date there is no due time, and no reminder that goes by it.
    if (given.dueDay === null) Object.assign(given, { dueTime: null }, given.remind === undefined && before.remind !== "custom" ? { remind: "none" } : {});
    if (given.dueTime === null && given.remind === undefined && (before.remind === "at" || before.remind === "hour")) given.remind = given.dueDay === null ? "none" : "morning";
    const fields = tidy({ ...before, ...given });
    const problem = fieldsProblem(fields) ?? (await linksProblem(tx, accountId, fields, row));
    if (problem) return taskRefuse(problem);
    const changed = (Object.keys(fields) as (keyof TaskFields)[]).filter((name) => fields[name] !== before[name]);
    if (changed.length === 0) return { ok: true as const };
    const newSeries = fields.repeat !== before.repeat;
    await tx.query(
      `update tasks set title = $2, notes = $3, priority = $4, project_id = $5, assignee_id = $6, due_day = $7, due_time = $8, plan_day = $9, minutes = $10, remind = $11, remind_day = $12, remind_time = $13, repeat_rule = $14,
         repeat_start = case when $15 then case when $14::text is null then null else $7 end else repeat_start end, repeat_day = case when $15 then case when $14::text is null then null else $7 end else repeat_day end,
         was_with = case when $6::text is null and assignee_id is null then was_with end, touched_at = now(), updated_at = now() where id = $1`,
      [id, fields.title, fields.notes, fields.priority, fields.projectId, fields.assigneeId, fields.dueDay, fields.dueTime, fields.planDay, fields.minutes, fields.remind, fields.remindDay, fields.remindTime, fields.repeat, newSeries],
    );
    if (changed.includes("assigneeId")) {
      const [who] = fields.assigneeId ? await tx.query<{ name: string }>("select coalesce(nullif(trim(name), ''), email) as name from users where id = $1", [fields.assigneeId]) : [];
      await recordTaskEvent(tx, accountId, id, who ? "assigned" : "unassigned", who?.name, fields.assigneeId);
    }
    const words = [...new Set(changed.filter((name) => name !== "assigneeId").map((name) => FIELD_WORDS[name]))];
    if (words.length) await recordTaskEvent(tx, accountId, id, "changed", words.join(", "));
    if (row.status !== "done") await setReminder(tx, accountId, id, fields, now);
    return { ok: true as const };
  });
}

export type StatusResult = TaskResult<{ /** The next task of a series, when this press made it. */ nextId: string | null; nextDay: string | null }>;
/**
 * Move a task to another status. Finishing one that repeats makes the next
 * one, once: the row is held, and `next_made_at` is set in the same
 * transaction. `skip` closes this date of a series without calling it done.
 */
export async function setTaskStatus(db: Db, accountId: string, id: string, status: TaskStatus, opts: { skip?: boolean; now?: Date } = {}): Promise<StatusResult> {
  if (!TASK_STATUSES.includes(status)) return taskRefuse("Choose a status.");
  const now = opts.now ?? new Date();
  return db.tx(async (tx) => {
    const row = await lockTask(tx, accountId, id);
    if (!row) return taskRefuse(NO_TASK);
    const nothing = { ok: true as const, nextId: null, nextDay: null };
    if (row.status === status) return nothing;
    if (opts.skip && !row.repeat_rule) return taskRefuse("Only a repeating task can be skipped.");
    if (status !== "done") {
      if (row.status === "done") await reopen(tx, accountId, row);
      await tx.query("update tasks set status = $2, done_at = null, done_by = null, skipped = false, archived_at = null, touched_at = now(), updated_at = now() where id = $1", [id, status]);
      await recordTaskEvent(tx, accountId, id, row.status === "done" ? "reopened" : "moved", TASK_STATUS_LABEL[status]);
      return nothing;
    }
    await tx.query("update tasks set status = 'done', done_at = $2, done_by = $3, skipped = $4, touched_at = now(), updated_at = now() where id = $1", [id, now, currentActor()?.userId ?? null, opts.skip ?? false]);
    await recordTaskEvent(tx, accountId, id, opts.skip ? "skipped" : "done");
    await dropHeldReminders(tx, accountId, id, "The task is done");
    return row.repeat_rule && !row.next_made_at ? { ok: true as const, ...(await makeNext(tx, accountId, row, now)) } : nothing;
  });
}

async function makeNext(tx: Queryable, accountId: string, row: any, now: Date): Promise<{ nextId: string | null; nextDay: string | null }> {
  const { today } = await taskClock(tx, accountId, now);
  await tx.query("update tasks set next_made_at = now() where id = $1", [row.id]);
  const day = nextTaskDay({ repeat: row.repeat_rule, start: row.repeat_start, day: row.repeat_day }, today);
  if (!day) return { nextId: null, nextDay: null };
  const steps = await tx.query<{ text: string }>("select text from task_steps where task_id = $1 order by position, id", [row.id]);
  const assigneeId = row.assignee_id && (await canHoldTask(tx, accountId, row.assignee_id)) ? row.assignee_id : null;
  const email = row.message_id ? { messageId: row.message_id, threadId: row.thread_id, from: row.email_from ?? "", subject: row.email_subject ?? "" } : null;
  const made = await insertTask(tx, accountId, { ...fieldsOf(row), assigneeId, dueDay: day, planDay: null }, { source: "repeat", email, quote: row.quote, steps: steps.map((step) => step.text), series: { start: row.repeat_start, day, of: row.id }, now });
  if (!made.ok) throw new Error(made.error);
  return { nextId: made.id, nextDay: made.id ? day : null };
}

/** Opening a finished task again: a next one that nobody has touched yet goes, so a slip of the finger leaves nothing behind. */
async function reopen(tx: Queryable, accountId: string, row: any): Promise<void> {
  const [next] = await tx.query<{ id: string }>("select id from tasks where repeat_of = $1 and status = 'todo' and touched_at is null for update", [row.id]);
  if (next) {
    await dropHeldReminders(tx, accountId, next.id, "The task was removed");
    await tx.query("delete from tasks where id = $1", [next.id]);
    await tx.query("update tasks set next_made_at = null where id = $1", [row.id]);
  }
  // It may have been somebody's who has left since.
  if (row.assignee_id && !(await canHoldTask(tx, accountId, row.assignee_id))) {
    await tx.query("update tasks set assignee_id = null, was_with_id = assignee_id, was_with = (select coalesce(nullif(trim(name), ''), email) from users where id = $2) where id = $1", [row.id, row.assignee_id]);
  }
}

export async function deleteTask(db: Db, accountId: string, id: string): Promise<TaskResult> {
  return db.tx(async (tx) => {
    if (!(await lockTask(tx, accountId, id))) return taskRefuse(NO_TASK);
    await dropHeldReminders(tx, accountId, id, "The task was deleted");
    await tx.query("delete from tasks where id = $1", [id]);
    return { ok: true as const };
  });
}

/** Put finished tasks away: one, or all of them. */
export async function archiveTasks(db: Queryable, accountId: string, id?: string): Promise<number> {
  return (await db.query("update tasks set archived_at = now(), updated_at = now() where mail_account_id = $1 and status = 'done' and archived_at is null and ($2::text is null or id = $2) returning id", [accountId, id ?? null])).length;
}

export type StepChange = { add: string } | { id: string; done: boolean } | { remove: string };
export async function changeSteps(db: Db, accountId: string, taskId: string, change: StepChange): Promise<TaskResult> {
  return db.tx(async (tx) => {
    if (!(await lockTask(tx, accountId, taskId))) return taskRefuse(NO_TASK);
    if ("add" in change) {
      const text = cleanStep(change.add);
      if (!text) return taskRefuse("Write what the step is.");
      const [count] = await tx.query<{ n: number; last: number }>("select count(*)::int as n, coalesce(max(position), -1)::int as last from task_steps where task_id = $1", [taskId]);
      if (count!.n >= MAX_TASK_STEPS) return taskRefuse(`A task can have at most ${MAX_TASK_STEPS} steps.`);
      await tx.query("insert into task_steps (id, task_id, position, text) values ($1, $2, $3, $4)", [`tst_${randomUUID()}`, taskId, count!.last + 1, text]);
    } else {
      const rows = "remove" in change ? await tx.query("delete from task_steps where id = $1 and task_id = $2 returning id", [change.remove, taskId]) : await tx.query("update task_steps set done = $3 where id = $1 and task_id = $2 returning id", [change.id, taskId, change.done]);
      if (rows.length === 0) return taskRefuse("That step was not found.");
    }
    await tx.query("update tasks set touched_at = now(), updated_at = now() where id = $1", [taskId]);
    return { ok: true as const };
  });
}

/**
 * The reminder's time has come. Marks it as sent and says what to send, or
 * null when there is nothing to do: done, moved, deleted, or sent before.
 * Call it in the transaction that queues the notification.
 */
export async function takeReminder(tx: Queryable, accountId: string, taskId: string, now = new Date()): Promise<{ at: Date; title: string; dueDay: string | null; dueTime: string | null; assignee: string | null } | null> {
  const [row] = await tx.query(
    `update tasks t set reminded_for = remind_at where id = $1 and mail_account_id = $2 and status <> 'done' and remind_at <= $3 and reminded_for is distinct from remind_at
     returning remind_at, title, due_day, due_time, (select coalesce(nullif(trim(u.name), ''), u.email) from users u where u.id = t.assignee_id) as assignee`,
    [taskId, accountId, now],
  );
  if (!row) return null;
  await recordTaskEvent(tx, accountId, taskId, "reminded");
  return { at: row.remind_at, title: row.title, dueDay: row.due_day, dueTime: row.due_time, assignee: row.assignee };
}
