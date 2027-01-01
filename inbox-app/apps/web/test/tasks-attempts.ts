import { createTask, EMPTY_TASK, saveTaskProject, saveTaskTemplate, type Db } from "@app/db";
import * as oneProject from "@/app/api/tasks/projects/[id]/route";
import * as pin from "@/app/api/projects/[id]/pin/route";
import * as oneTask from "@/app/api/tasks/[id]/route";
import * as taskEmail from "@/app/api/tasks/[id]/email/route";
import * as taskStatus from "@/app/api/tasks/[id]/status/route";
import * as taskSteps from "@/app/api/tasks/[id]/steps/route";
import * as suggestion from "@/app/api/tasks/suggestions/[id]/route";
import * as template from "@/app/api/tasks/templates/[id]/route";

const PROJECT = { name: "Private project", notes: "", color: 0, dueDay: null };
const TEMPLATE = { name: "Private template", title: "", notes: "", priority: "normal" as const, projectId: null, assigneeId: null, dueInDays: null, dueTime: null, remind: "none" as const, minutes: null, steps: [] };

/** The tasks part of auth-isolation-routes.test.ts. */
export async function tasksFixtures(db: Db, put: (table: string, values: Record<string, unknown>) => Promise<string>, accountId: string) {
  const about = { messageId: "m_task", threadId: "t_task", from: "Private sender", subject: "Private subject" };
  const task = await createTask(db, accountId, { ...EMPTY_TASK, title: "Private task" }, { email: about, source: "person" });
  const project = await saveTaskProject(db, accountId, PROJECT);
  const made = await saveTaskTemplate(db, accountId, TEMPLATE);
  if (!task.ok || !project.ok || !made.ok) throw new Error("The tasks fixtures could not be made");
  const suggest = (position: number) => put("task_suggestions", { mail_account_id: accountId, message_id: "m_task", thread_id: "t_task", email_subject: "Private subject", position, title: "Private suggestion", quote: "Private words" });
  return { task: task.id, taskProject: project.id, taskTemplate: made.id, taskSuggestion: await suggest(0), taskSuggestionToo: await suggest(1) };
}

export const TASK_ATTEMPTS = [
  { name: "pin a project", module: pin, method: "PUT", id: "taskProject", body: { pinned: true } },
  { name: "task change", module: oneTask, method: "PATCH", id: "task", body: { title: "Taken over" } },
  { name: "task steps", module: taskSteps, method: "POST", id: "task", body: { add: "Taken over" } },
  { name: "finish a task", module: taskStatus, method: "POST", id: "task", body: { status: "done" } },
  { name: "archive a task's email", module: taskEmail, method: "POST", id: "task", body: {} },
  { name: "accept a suggestion", module: suggestion, method: "POST", id: "taskSuggestion", body: { do: "accept" } },
  { name: "dismiss a suggestion", module: suggestion, method: "POST", id: "taskSuggestionToo", body: { do: "dismiss" } },
  { name: "project change", module: oneProject, method: "PUT", id: "taskProject", body: { ...PROJECT, name: "Taken over" } },
  { name: "close a project", module: oneProject, method: "PATCH", id: "taskProject", body: { archived: true } },
  { name: "template change", module: template, method: "PUT", id: "taskTemplate", body: { ...TEMPLATE, name: "Taken over" } },
  { name: "delete a template", module: template, method: "DELETE", id: "taskTemplate" },
  { name: "delete a project", module: oneProject, method: "DELETE", id: "taskProject" },
  { name: "delete a task", module: oneTask, method: "DELETE", id: "task" },
] as const;
