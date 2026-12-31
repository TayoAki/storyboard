"use client";

import { TASK_STATUS_LABEL, TASK_STATUSES, type TaskStatus } from "@app/core";
import type { Task, TaskStep } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { COMPOSE } from "@/components/mail/types";
import { Button, Card, Checkbox, Grow, IconButton, Input, LinkButton, Row, SegmentedControl, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { taskHref } from "./links";
import { useFinish } from "./TaskList";

/** The buttons on a task's own page. */

const OPEN = TASK_STATUSES.filter((status) => status !== "done");
export function StatusControls({ task }: { task: Task }) {
  const api = useApi();
  const toast = useToast();
  const { finish, busy } = useFinish();
  const move = async (status: TaskStatus) => { const result = await api.run(`/api/tasks/${encodeURIComponent(task.id)}/status`, { body: { status } }); if (!result.ok) toast.error("That did not work", result.error); };
  if (task.status === "done") return <div><Button icon="undo" loading={api.busy} onClick={() => move("todo")}>Open it again</Button></div>;
  return (
    <Row>
      <SegmentedControl label="Status" value={task.status} onChange={(value) => move(value as TaskStatus)} options={OPEN.map((value) => ({ value, label: TASK_STATUS_LABEL[value], disabled: api.busy }))} />
      <Button variant="primary" icon="check" loading={busy} onClick={() => finish(task, { here: true })}>Finish</Button>
      {task.repeat && <Button loading={busy} onClick={() => finish(task, { skip: true, here: true })}>Skip this one</Button>}
    </Row>
  );
}

export function DeleteTaskButton({ task }: { task: Pick<Task, "id" | "title" | "repeat" | "status"> }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
      const ends = task.repeat && task.status !== "done";
      if (!(await confirm({ title: `Delete “${task.title}”?`, message: ends ? "This also ends the repeat. To leave out only this date, press “Skip this one”. This cannot be undone." : "This cannot be undone. An email it came from stays where it is.", confirmLabel: "Delete", danger: true }))) return;
      const result = await api.run(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE", refresh: false });
      if (!result.ok) return toast.error("Could not delete it", result.error);
      toast.success("Task deleted");
      router.push("/tasks");
      router.refresh();
    }}>Delete</Button>
  );
}

export function StepsCard({ taskId, steps, act }: { taskId: string; steps: TaskStep[]; act: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [text, setText] = useState("");
  const run = async (body: unknown) => { const result = await api.run(`/api/tasks/${encodeURIComponent(taskId)}/steps`, { body }); if (!result.ok) toast.error("That did not work", result.error); return result.ok; };
  if (!act && steps.length === 0) return null;
  return (
    <Card title="Steps" description={steps.length ? `${steps.filter((step) => step.done).length} of ${steps.length} done` : undefined}>
      <Stack gap={3}>
        {steps.map((step) => (
          <Row key={step.id} nowrap>
            <Grow><Checkbox label={step.text} checked={step.done} disabled={!act || api.busy} onChange={(event) => run({ id: step.id, done: event.target.checked })} /></Grow>
            {act && <IconButton icon="close" size="sm" label={`Remove the step “${step.text}”`} disabled={api.busy} onClick={() => run({ remove: step.id })} />}
          </Row>
        ))}
        {act && (
          <form onSubmit={async (event) => { event.preventDefault(); if (text.trim() && (await run({ add: text }))) setText(""); }}>
            <Row nowrap><Grow><Input aria-label="New step" placeholder="Add a step" value={text} maxLength={200} onChange={(event) => setText(event.target.value)} /></Grow><Button type="submit" loading={api.busy}>Add</Button></Row>
          </form>
        )}
      </Stack>
    </Card>
  );
}

/** After finishing: two offers about the email. Nothing happens to it without a press. */
export function EmailAfter({ task, archived }: { task: Pick<Task, "id" | "messageId">; archived: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Card title="What about the email?" description="The task is finished. The email is still as it was; choose what should happen to it, or leave it.">
      <Row>
        <Button icon="archive" loading={api.busy} disabled={archived} onClick={async () => {
          const result = await api.run(`/api/tasks/${encodeURIComponent(task.id)}/email`);
          if (result.ok) toast.success("Going to the archive", "You can undo it on the Mail screen, under Recent changes."); else toast.error("Could not archive it", result.error);
        }}>{archived ? "Archived" : "Archive the conversation"}</Button>
        {task.messageId && <LinkButton icon="reply" href={COMPOSE.reply(task.messageId, taskHref(task.id))}>Write a reply</LinkButton>}
      </Row>
    </Card>
  );
}

export function PutAwayButton({ id, count }: { id?: string; count?: number }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button size={id ? "sm" : "md"} icon="archive" loading={api.busy} onClick={async () => {
      const result = await api.run<{ count: number }>("/api/tasks/archive", { body: id ? { id } : {} });
      if (result.ok) toast.success(result.data.count === 1 ? "1 task put away" : `${result.data.count} tasks put away`); else toast.error("That did not work", result.error);
    }}>{id ? "Put away" : `Put all ${count} away`}</Button>
  );
}

export function TaskSampleButton() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button icon="flask" loading={api.busy} onClick={async () => {
      const result = await api.run<{ tasks: number }>("/api/tasks/sample");
      if (result.ok) toast.success("Sample data added", `${result.data.tasks} tasks, 3 projects and 2 templates.`); else toast.error("Could not add sample data", result.error);
    }}>Fill with sample data</Button>
  );
}
