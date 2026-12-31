import { dayLabel, describeRepeat, dueWords, parseRepeat } from "@app/core";
import type { Task, TaskEvent } from "@app/db";

/** Texts about a task, the same on every screen. */

export function dueText(task: Pick<Task, "dueDay" | "dueTime" | "status">, today: string): string | null {
  if (!task.dueDay) return null;
  const words = task.status === "done" ? null : dueWords(task.dueDay, today); // a finished task is not late
  return `${words ?? dayLabel(task.dueDay, task.dueDay.slice(0, 4) !== today.slice(0, 4))}${task.dueTime ? `, ${task.dueTime}` : ""}`;
}
export const isOverdue = (task: Pick<Task, "dueDay" | "status">, today: string) => task.status !== "done" && task.dueDay !== null && task.dueDay < today;
export function repeatText(repeat: string): string {
  const parsed = parseRepeat(repeat);
  return parsed.ok ? describeRepeat(parsed.rule) : "Repeats";
}
export const minutesText = (minutes: number): string => {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours ? `${hours} h` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ") || "0 min";
};
export const SOURCE_TEXT = (task: Pick<Task, "source" | "ruleName" | "createdBy">): string => {
  if (task.source === "rule") return task.ruleName ? `Made by your rule “${task.ruleName}”` : "Made by a rule";
  if (task.source === "suggestion") return `Suggested by the AI${task.createdBy ? `, accepted by ${task.createdBy}` : ""}`;
  if (task.source === "repeat") return "Made when the one before it was finished";
  if (task.source === "sample") return "Sample data";
  return `Made by ${task.createdBy ?? "someone"}${task.source === "template" ? " from a template" : ""}`;
};
export function eventText(event: TaskEvent): string {
  const { detail } = event;
  switch (event.kind) {
    case "made": return detail ? `Made by the rule “${detail}”` : "Made";
    case "changed": return `Changed: ${detail}`;
    case "assigned": return `Given to ${detail}`;
    case "unassigned": return "Given to nobody";
    case "left": return `${detail ?? "The person"} no longer works in this mailbox, so the task is nobody’s now`;
    case "moved": return `Moved to “${detail}”`;
    case "reopened": return "Opened again";
    case "done": return "Finished";
    case "skipped": return "This date was skipped";
    case "reminded": return "Reminder time reached";
    case "email_archived": return "The conversation was sent to the archive";
    case "rule_undone": return "The rule that made this was undone. The task stayed, because someone had changed it";
    default: return "Changed";
  }
}
