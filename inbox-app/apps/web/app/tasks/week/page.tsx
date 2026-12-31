import { addDays, dayLabel, isRealDay, startOfWeek } from "@app/core";
import { listTasks } from "@app/db";
import { TASK_LINKS } from "@/components/tasks/links";
import { one, tasksPage, type SearchParams } from "@/components/tasks/load";
import { PlanSelect } from "@/components/tasks/quick";
import { TaskList } from "@/components/tasks/TaskList";
import { minutesText } from "@/components/tasks/words";
import { Card, EmptyState, Grid, LinkButton, PageHeader, Row, SectionNav, Stack, WidePage } from "@/components/ui";

export const dynamic = "force-dynamic";

/** The plan for a week: which day you mean to do what, apart from when it is due. */
export default async function WeekPlanPage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act } = page;
  const date = one((await searchParams).date);
  const monday = startOfWeek(isRealDay(date) ? date : today, 1);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const sunday = days[6]!;
  const [planned, done, open] = await Promise.all([
    listTasks(db, accountId, { planFrom: monday, planTo: sunday, limit: 500 }), listTasks(db, accountId, { view: "done", planFrom: monday, planTo: sunday, limit: 500 }), listTasks(db, accountId, { dueBefore: sunday, limit: 500 }),
  ]);
  const leftOver = await listTasks(db, accountId, { planTo: addDays(monday, -1), limit: 100 });
  const taken = new Set([...planned.items, ...leftOver.items].map((task) => task.id));
  const waiting = [...leftOver.items, ...open.items.filter((task) => !taken.has(task.id) && task.planDay === null)];
  const selects = (tasks: typeof waiting) => (act ? Object.fromEntries(tasks.map((task) => [task.id, <PlanSelect key={task.id} taskId={task.id} title={task.title} planDay={task.planDay} days={days} />])) : undefined);
  const all = [...planned.items, ...done.items];
  const total = all.reduce((sum, task) => sum + (task.minutes ?? 0), 0);
  return (
    <WidePage>
      <PageHeader eyebrow="Tasks" title="Week plan" description={`${dayLabel(monday)} to ${dayLabel(sunday)}. Give each task the day you mean to do it.`} actions={<Row>
        <LinkButton icon="chevron-left" href={`/tasks/week?date=${addDays(monday, -7)}`}>Week before</LinkButton>
        <LinkButton href="/tasks/week">This week</LinkButton>
        <LinkButton iconEnd="chevron-right" href={`/tasks/week?date=${addDays(monday, 7)}`}>Week after</LinkButton>
      </Row>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        <Card flush title={`To plan (${waiting.length})`} description="Due by the end of this week, or left over from an earlier plan.">
          {waiting.length === 0 ? <EmptyState compact title="Everything due this week has a day" /> : <TaskList tasks={waiting} today={today} act={act} label="To plan" end={selects(waiting)} />}
        </Card>
        <p className="ui-muted">{all.length === 1 ? "1 task is" : `${all.length} tasks are`} planned for this week, {done.items.length} finished{total ? `. Together about ${minutesText(total)}` : ""}.</p>
        <Grid min={330} style={{ alignItems: "start" }}>
          {days.map((day) => {
            const tasks = [...planned.items, ...done.items].filter((task) => task.planDay === day);
            const minutes = tasks.reduce((sum, task) => sum + (task.minutes ?? 0), 0);
            return (
              <Card key={day} flush title={`${dayLabel(day, false)}${day === today ? ", today" : ""}`} description={minutes ? `About ${minutesText(minutes)}` : undefined}>
                {tasks.length === 0 ? <p className="ui-muted" style={{ margin: 0, padding: "var(--s-3) var(--s-4)" }}>Nothing planned</p> : <TaskList tasks={tasks} today={today} act={act} label={dayLabel(day)} hide={["project"]} end={selects(tasks.filter((task) => task.status !== "done"))} />}
              </Card>
            );
          })}
        </Grid>
      </Stack>
    </WidePage>
  );
}
