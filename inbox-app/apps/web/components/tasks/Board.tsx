"use client";

import { TASK_STATUS_LABEL, TASK_STATUSES, type TaskStatus } from "@app/core";
import type { Task } from "@app/db";
import Link from "next/link";
import { Badge, Card, EmptyState, Grid, IconButton, Row, Stack, useApi, useToast } from "@/components/ui";
import { taskHref } from "./links";
import { TaskMeta, useFinish } from "./TaskList";

/** One column per status. A card moves with its arrows, so it works the same with a keyboard and on a phone. */
export function Board({ columns, today, act, more }: { columns: Record<TaskStatus, Task[]>; today: string; act: boolean; more: Record<TaskStatus, number> }) {
  const api = useApi();
  const toast = useToast();
  const { finish, busy } = useFinish();
  const move = async (task: Task, to: TaskStatus) => {
    if (to === "done") return finish(task);
    const result = await api.run(`/api/tasks/${encodeURIComponent(task.id)}/status`, { body: { status: to } });
    if (!result.ok) toast.error("Could not move it", result.error);
  };
  return (
    <Grid min={215} style={{ alignItems: "start" }}>
      {TASK_STATUSES.map((status, index) => (
        <Card key={status} title={<Row gap={2}>{TASK_STATUS_LABEL[status]}<Badge>{columns[status].length + more[status]}</Badge></Row>}>
          <Stack gap={3}>
            {columns[status].length === 0 && <EmptyState compact title="Nothing here" />}
            {columns[status].map((task) => {
              const [left, right] = [TASK_STATUSES[index - 1], TASK_STATUSES[index + 1]];
              return (
                <div key={task.id} style={{ border: "1px solid var(--line)", borderRadius: "var(--radius)", padding: "var(--s-3)" }}>
                  <Link href={taskHref(task.id)} style={{ fontWeight: 500 }}>{task.title}</Link>
                  <div style={{ marginTop: "var(--s-2)" }}><TaskMeta task={task} today={today} hide={["status"]} /></div>
                  {act && (
                    <Row gap={1} style={{ marginTop: "var(--s-2)" }}>
                      {left && <IconButton size="sm" icon="arrow-left" label={`Move “${task.title}” to ${TASK_STATUS_LABEL[left]}`} disabled={api.busy || busy} onClick={() => move(task, left)} />}
                      {right && <IconButton size="sm" icon="arrow-right" label={`Move “${task.title}” to ${TASK_STATUS_LABEL[right]}`} disabled={api.busy || busy} onClick={() => move(task, right)} />}
                    </Row>
                  )}
                </div>
              );
            })}
            {more[status] > 0 && <span className="ui-muted">{more[status]} more, not shown. {status === "done" ? <Link href="/tasks/done">See all that is done</Link> : "Narrow it down above."}</span>}
          </Stack>
        </Card>
      ))}
    </Grid>
  );
}
