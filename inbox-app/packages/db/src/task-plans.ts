import { randomUUID } from "node:crypto";
import { addDays, isClockTime, isRealDay, notifyText, reminderInstant, taskTitle, TASK_PRIORITIES, TASK_REMINDERS, type TaskPriority, type TaskReminder } from "@app/core";
import type { Db, Queryable } from "./db";
import { EMPTY_TASK, insertTask, MAX_TASK_STEPS, type TaskEmail, type TaskFields } from "./task-changes";
import { canHoldTask, dropHeldReminders, getTaskSettings, queueReminder, recordTaskEvent, taskClock, taskRefuse, type TaskResult } from "./task-store";

/** Projects, templates, settings, and the tasks a rule makes. */

/** The calendar's colours, 1 to 6. */
export const PROJECT_COLORS = 6;
export type TaskProject = { id: string; name: string; notes: string; color: number; dueDay: string | null; archived: boolean; /** In the mail sidebar. */ pinned: boolean; open: number; done: number; overdue: number; nextDue: string | null };
const PROJECTS = `select p.*, count(t.id) filter (where t.status <> 'done')::int as open, count(t.id) filter (where t.status = 'done' and not t.skipped)::int as done,
    count(t.id) filter (where t.status <> 'done' and t.due_day < $2)::int as overdue, min(t.due_day) filter (where t.status <> 'done') as next_due
  from task_projects p left join tasks t on t.project_id = p.id where p.mail_account_id = $1`;
const toProject = (row: any): TaskProject => ({ id: row.id, name: row.name, notes: row.notes, color: row.color, dueDay: row.due_day, archived: row.archived_at !== null, pinned: row.pinned_at !== null, open: row.open, done: row.done, overdue: row.overdue, nextDue: row.next_due });

export async function listTaskProjects(db: Queryable, accountId: string, today: string): Promise<TaskProject[]> {
  return (await db.query(`${PROJECTS} group by p.id order by (p.archived_at is not null), p.position, lower(p.name)`, [accountId, today])).map(toProject);
}
export async function getTaskProject(db: Queryable, accountId: string, id: string, today: string): Promise<TaskProject | null> {
  const [row] = await db.query(`${PROJECTS} and p.id = $3 group by p.id`, [accountId, today, id]);
  return row ? toProject(row) : null;
}
export type ProjectInput = { name: string; notes: string; color: number; dueDay: string | null };
const MAX_PROJECTS = 200;
const duplicate = (error: unknown) => (error as { code?: string })?.code === "23505";

export async function saveTaskProject(db: Queryable, accountId: string, input: ProjectInput, id?: string): Promise<TaskResult<{ id: string }>> {
  const name = notifyText(input.name, 100);
  if (!name) return taskRefuse("Give the project a name.");
  if (input.dueDay !== null && !isRealDay(input.dueDay)) return taskRefuse("The date is not a date.");
  if (input.notes.length > 5000) return taskRefuse("Keep the notes under 5,000 characters.");
  const color = Number.isInteger(input.color) && input.color >= 1 && input.color <= PROJECT_COLORS ? input.color : 1;
  try {
    if (id) {
      const rows = await db.query("update task_projects set name = $3, notes = $4, color = $5, due_day = $6, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, name, input.notes.trim(), color, input.dueDay]);
      return rows.length ? { ok: true, id } : taskRefuse("That project was not found.");
    }
    const made = `tpr_${randomUUID()}`;
    const rows = await db.query("insert into task_projects (id, mail_account_id, name, notes, color, due_day, position) select $1, $2, $3, $4, $5, $6, (select coalesce(max(position), -1) + 1 from task_projects where mail_account_id = $2) where (select count(*) from task_projects where mail_account_id = $2) < $7 returning id", [made, accountId, name, input.notes.trim(), color, input.dueDay, MAX_PROJECTS]);
    return rows.length ? { ok: true, id: made } : taskRefuse(`There can be at most ${MAX_PROJECTS} projects.`);
  } catch (error) {
    if (duplicate(error)) return taskRefuse("There is already a project with that name.");
    throw error;
  }
}
export async function archiveTaskProject(db: Queryable, accountId: string, id: string, archived: boolean): Promise<TaskResult> {
  const rows = await db.query("update task_projects set archived_at = case when $3 then coalesce(archived_at, now()) end, pinned_at = case when $3 then null else pinned_at end, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, archived]);
  return rows.length ? { ok: true } : taskRefuse("That project was not found.");
}
/** The project goes; its tasks stay, without a project, and its conversations stay in the mailbox. */
export async function deleteTaskProject(db: Queryable, accountId: string, id: string): Promise<TaskResult> {
  return (await db.query("delete from task_projects where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length ? { ok: true } : taskRefuse("That project was not found.");
}

// ---- templates ----

export type TaskTemplateInput = {
  name: string; title: string; notes: string; priority: TaskPriority; projectId: string | null; assigneeId: string | null;
  dueInDays: number | null; dueTime: string | null; remind: TaskReminder; minutes: number | null; steps: string[];
};
export type TaskTemplate = TaskTemplateInput & { id: string; projectName: string | null; assigneeName: string | null; /** Rules that use it. */ rules: string[] };
const TEMPLATES = `select m.*, p.name as project_name, coalesce(nullif(trim(u.name), ''), u.email) as assignee_name,
    coalesce((select array_agg(r.name order by r.position) from rules r where r.mail_account_id = m.mail_account_id and exists (select 1 from jsonb_array_elements(r.actions) x where x->>'type' = 'create_task' and x->'params'->>'templateId' = m.id)), '{}') as rules
  from task_templates m left join task_projects p on p.id = m.project_id left join users u on u.id = m.assignee_id where m.mail_account_id = $1`;
const toTemplate = (row: any): TaskTemplate => ({
  id: row.id, name: row.name, title: row.title, notes: row.notes, priority: row.priority, projectId: row.project_id, projectName: row.project_name, assigneeId: row.assignee_id, assigneeName: row.assignee_name,
  dueInDays: row.due_in_days, dueTime: row.due_time, remind: row.remind, minutes: row.minutes, steps: row.steps, rules: row.rules,
});
export async function listTaskTemplates(db: Queryable, accountId: string): Promise<TaskTemplate[]> {
  return (await db.query(`${TEMPLATES} order by lower(m.name)`, [accountId])).map(toTemplate);
}
export async function getTaskTemplate(db: Queryable, accountId: string, id: string): Promise<TaskTemplate | null> {
  const [row] = await db.query(`${TEMPLATES} and m.id = $2`, [accountId, id]);
  return row ? toTemplate(row) : null;
}

function templateProblem(input: TaskTemplateInput): string | null {
  if (!notifyText(input.name, 100)) return "Give the template a name.";
  if (input.title.length > 200) return "Keep the title under 200 characters.";
  if (input.notes.length > 10_000) return "Keep the notes under 10,000 characters.";
  if (!TASK_PRIORITIES.includes(input.priority)) return "Choose a priority.";
  if (input.dueInDays !== null && !(Number.isInteger(input.dueInDays) && input.dueInDays >= 0 && input.dueInDays <= 365)) return "Due must be between 0 and 365 days later.";
  if (input.dueTime !== null && (!isClockTime(input.dueTime) || input.dueInDays === null)) return "A due time needs a number of days first.";
  if (!TASK_REMINDERS.includes(input.remind) || input.remind === "custom") return "Choose a reminder that goes by the due date.";
  if (input.remind !== "none" && input.dueInDays === null) return "A reminder needs a due date: say after how many days the task is due.";
  if ((input.remind === "at" || input.remind === "hour") && !input.dueTime) return "Give a due time first, or choose another reminder.";
  if (input.minutes !== null && !(Number.isInteger(input.minutes) && input.minutes >= 1 && input.minutes <= 6000)) return "The time it takes must be between 1 and 6,000 minutes.";
  return input.steps.length > MAX_TASK_STEPS ? `A template can have at most ${MAX_TASK_STEPS} steps.` : null;
}
export async function saveTaskTemplate(db: Db, accountId: string, input: TaskTemplateInput, id?: string): Promise<TaskResult<{ id: string }>> {
  const problem = templateProblem(input);
  if (problem) return taskRefuse(problem);
  try {
    return await db.tx(async (tx) => {
      if (input.projectId && !(await tx.query("select 1 from task_projects where id = $1 and mail_account_id = $2 for share", [input.projectId, accountId])).length) return taskRefuse("That project was not found.");
      if (input.assigneeId && !(await canHoldTask(tx, accountId, input.assigneeId))) return taskRefuse("Choose someone in the team who can work on mail.");
      const values = [accountId, notifyText(input.name, 100), notifyText(input.title, 200), input.notes.trim(), input.priority, input.projectId, input.assigneeId, input.dueInDays, input.dueTime, input.remind, input.minutes, input.steps.map((step) => notifyText(step, 200)).filter(Boolean)];
      if (id) {
        const rows = await tx.query("update task_templates set name = $2, title = $3, notes = $4, priority = $5, project_id = $6, assignee_id = $7, due_in_days = $8, due_time = $9, remind = $10, minutes = $11, steps = $12, updated_at = now() where mail_account_id = $1 and id = $13 returning id", [...values, id]);
        return rows.length ? { ok: true as const, id } : taskRefuse("That template was not found.");
      }
      const [count] = await tx.query<{ n: number }>("select count(*)::int as n from task_templates where mail_account_id = $1", [accountId]);
      if (count!.n >= 100) return taskRefuse("There can be at most 100 templates.");
      const made = `ttp_${randomUUID()}`;
      await tx.query("insert into task_templates (mail_account_id, name, title, notes, priority, project_id, assignee_id, due_in_days, due_time, remind, minutes, steps, id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)", [...values, made]);
      return { ok: true as const, id: made };
    });
  } catch (error) {
    if (duplicate(error)) return taskRefuse("There is already a template with that name.");
    throw error;
  }
}
export async function deleteTaskTemplate(db: Queryable, accountId: string, id: string): Promise<TaskResult> {
  return (await db.query("delete from task_templates where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length ? { ok: true } : taskRefuse("That template was not found.");
}

/** A template as the fields of a new task, with its dates counted from today. */
export function fieldsFromTemplate(template: TaskTemplateInput, today: string, title: string): TaskFields {
  return {
    ...EMPTY_TASK, title, notes: template.notes, priority: template.priority, projectId: template.projectId, assigneeId: template.assigneeId, minutes: template.minutes,
    dueDay: template.dueInDays === null ? null : addDays(today, template.dueInDays), dueTime: template.dueInDays === null ? null : template.dueTime, remind: template.dueInDays === null ? "none" : template.remind,
  };
}

// ---- the rule action ----

/**
 * The task a rule makes. Everything but the words in the title comes from the
 * user's template; the email cannot choose the project or the person. Run
 * twice, whether as a retry or because the email was processed again, it
 * finds the task that is there.
 */
export async function createTaskByRule(db: Db, input: { accountId: string; actionId: string; ruleName: string | null; templateId?: string; email: TaskEmail; from: { name?: string; email: string }; now?: Date }): Promise<{ taskId: string; mine: boolean; note?: string }> {
  const { accountId, actionId, email } = input;
  return db.tx(async (tx) => {
    const template = input.templateId ? await getTaskTemplate(tx, accountId, input.templateId) : null;
    const { today } = await taskClock(tx, accountId, input.now);
    const title = taskTitle(template?.title, { subject: email.subject, from: input.from });
    const fields = template ? fieldsFromTemplate(template, today, title) : { ...EMPTY_TASK, title };
    const made = await insertTask(tx, accountId, fields, { source: "rule", email, actionId, ruleName: input.ruleName, steps: template?.steps, now: input.now });
    if (!made.ok) throw new Error(made.error);
    const gone = input.templateId && !template ? "The rule’s template is gone, so this is a plain task." : undefined;
    if (made.id) return { taskId: made.id, mine: true, note: gone };
    const [there] = await tx.query<{ id: string; action_id: string | null }>("select id, action_id from tasks where mail_account_id = $1 and (action_id = $2 or (source = 'rule' and message_id = $3)) order by (action_id = $2) desc nulls last limit 1", [accountId, actionId, email.messageId]);
    if (!there) throw new Error("The task could not be made");
    return { taskId: there.id, mine: there.action_id === actionId, note: there.action_id === actionId ? gone : "A rule had already made a task from this email." };
  });
}

/** Undo of the rule action: the task goes, unless a person has changed it since. Then it stays, and says so. */
export async function undoTaskByRule(db: Db, accountId: string, actionId: string): Promise<"removed" | "kept" | "gone"> {
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ id: string; touched: boolean }>("select id, touched_at is not null as touched from tasks where action_id = $1 and mail_account_id = $2 for update", [actionId, accountId]);
    if (!row) return "gone";
    if (row.touched) {
      const [said] = await tx.query("select 1 from task_events where task_id = $1 and kind = 'rule_undone'", [row.id]);
      if (!said) await recordTaskEvent(tx, accountId, row.id, "rule_undone");
      return "kept";
    }
    await dropHeldReminders(tx, accountId, row.id, "The rule was undone");
    await tx.query("delete from tasks where id = $1", [row.id]);
    return "removed";
  });
}

// ---- settings ----

export async function saveTaskSettings(db: Db, accountId: string, input: { suggestions: boolean; channelId: string | null; remindTime: string }, now = new Date()): Promise<TaskResult<{ /** Reminders that moved because of the new hour. */ moved: number }>> {
  if (!isClockTime(input.remindTime)) return taskRefuse("Choose the hour for reminders.");
  return db.tx(async (tx) => {
    if (input.channelId && !(await tx.query("select 1 from notify_channels where id = $1 and mail_account_id = $2 and status <> 'removing' for share", [input.channelId, accountId])).length) return taskRefuse("That channel was not found.");
    const before = await getTaskSettings(tx, accountId);
    await tx.query(
      `insert into task_settings (mail_account_id, suggestions, channel_id, remind_time) values ($1, $2, $3, $4)
       on conflict (mail_account_id) do update set suggestions = excluded.suggestions, channel_id = excluded.channel_id, remind_time = excluded.remind_time, updated_at = now()`,
      [accountId, input.suggestions, input.channelId, input.remindTime],
    );
    if (before.remindTime === input.remindTime) return { ok: true as const, moved: 0 };
    // Reminders that go by this hour and are still ahead move with it.
    const { zone } = await taskClock(tx, accountId, now);
    const rows = await tx.query("select id, remind, due_day, due_time from tasks where mail_account_id = $1 and status <> 'done' and remind in ('morning', 'day_before') and remind_at > $2 and reminded_for is distinct from remind_at for update", [accountId, now]);
    let moved = 0;
    for (const row of rows) {
      const at = reminderInstant({ remind: row.remind, dueDay: row.due_day, dueTime: row.due_time }, zone, input.remindTime);
      // Today's new hour may have passed already: then it goes now rather than not at all.
      if (!at) continue;
      await tx.query("update tasks set remind_at = $2, reminded_for = null where id = $1", [row.id, at]);
      await queueReminder(tx, accountId, row.id, at);
      moved++;
    }
    return { ok: true as const, moved };
  });
}
