"use client";

import { dayLabel } from "@app/core";
import type { Task } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ColorDot } from "@/components/calendar/Views";
import { Badge, Grow, IconButton, Row, useApi, useToast } from "@/components/ui";
import { taskHref } from "./links";
import { dueText, isOverdue, minutesText } from "./words";

type Hide = "due" | "project" | "person" | "status";
type StatusAnswer = { nextDay: string | null };
/** Finishing a task, the same everywhere. It says when a repeating one comes back, and never touches the email. */
export function useFinish() {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const finish = async (task: Pick<Task, "id" | "threadId">, opts: { skip?: boolean; here?: boolean } = {}) => {
    const result = await api.run<StatusAnswer>(`/api/tasks/${encodeURIComponent(task.id)}/status`, { body: { status: "done", ...(opts.skip ? { skip: true } : {}) } });
    if (!result.ok) return void toast.error("That did not work", result.error);
    const undo = { label: "Undo", onClick: async () => { const back = await api.run(`/api/tasks/${encodeURIComponent(task.id)}/status`, { body: { status: "todo" } }); if (!back.ok) toast.error("Could not undo", back.error); } };
    toast({
      title: opts.skip ? "Skipped" : "Done", tone: "good", duration: 8000, description: result.data.nextDay ? `The next one is due ${dayLabel(result.data.nextDay)}.` : undefined,
      action: task.threadId && !opts.skip && !opts.here ? { label: "What about the email?", onClick: () => router.push(taskHref(task.id)) } : undo,
    });
  };
  return { finish, busy: api.busy };
}

export function TaskMeta({ task, today, hide = [] }: { task: Task; today: string; hide?: Hide[] }) {
  const due = dueText(task, today);
  return (
    <Row gap={2}>
      {due && !hide.includes("due") && <Badge tone={isOverdue(task, today) ? "bad" : task.dueDay === today && task.status !== "done" ? "warn" : "neutral"} icon="calendar">{due}</Badge>}
      {task.priority !== "normal" && <Badge tone={task.priority === "high" ? "warn" : "neutral"}>{task.priority === "high" ? "High priority" : "Low priority"}</Badge>}
      {!hide.includes("status") && (task.status === "doing" || task.status === "waiting") && <Badge tone="info">{task.status === "doing" ? "Doing" : "Waiting"}</Badge>}
      {task.reminded && task.status !== "done" && <Badge tone="accent" icon="bell">Reminder</Badge>}
      {task.repeat && <Badge icon="refresh">Repeats</Badge>}
      {task.projectName && !hide.includes("project") && <span className="ui-muted" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><ColorDot color={task.projectColor ?? 1} />{task.projectName}</span>}
      {!hide.includes("person") && (task.assigneeName ? <span className="ui-muted">{task.assigneeName}</span> : task.wasWith ? <span className="ui-muted">Nobody’s, was {task.wasWith}’s</span> : null)}
      {task.steps > 0 && <span className="ui-muted">{task.stepsDone} of {task.steps} steps</span>}
      {task.minutes !== null && <span className="ui-muted">{minutesText(task.minutes)}</span>}
      {task.emailFrom !== null && <span className="ui-muted">Email from {task.emailFrom}</span>}
    </Row>
  );
}

/** Tasks one under the other, each with a button to finish it. `end` holds a control per task, by id. */
export function TaskList({ tasks, today, act, hide, label, end }: { tasks: Task[]; today: string; act: boolean; hide?: Hide[]; label: string; end?: Record<string, ReactNode> }) {
  const { finish, busy } = useFinish();
  return (
    <ul aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {tasks.map((task, index) => (
        <li key={task.id} style={{ display: "flex", gap: "var(--s-3)", alignItems: "flex-start", padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>
          {act && task.status !== "done" && <IconButton icon="check-circle" label={`Finish “${task.title}”`} disabled={busy} onClick={() => finish(task)} />}
          <Grow>
            <Link href={taskHref(task.id)} style={{ fontWeight: 500, textDecoration: task.status === "done" ? "line-through" : undefined }}>{task.title}</Link>
            <div style={{ marginTop: "var(--s-1)" }}><TaskMeta task={task} today={today} hide={hide} /></div>
          </Grow>
          {end?.[task.id]}
        </li>
      ))}
    </ul>
  );
}
