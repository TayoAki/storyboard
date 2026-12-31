import { addDays, dayLabel, dueWords } from "@app/core";
import { listTasks } from "@app/db";
import { TASK_LINKS } from "@/components/tasks/links";
import { one, tasksPage, type SearchParams } from "@/components/tasks/load";
import { ListFilters } from "@/components/tasks/quick";
import { TaskList } from "@/components/tasks/TaskList";
import { Card, EmptyState, LinkButton, PageHeader, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Everything that is still to come: day by day for two weeks, then by month, then without a date. */
export default async function UpcomingPage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act } = page;
  const params = await searchParams;
  const [project, assignee] = [one(params.project), one(params.person)];
  const [later, undated] = await Promise.all([listTasks(db, accountId, { dueAfter: today, project, assignee, limit: 500 }), listTasks(db, accountId, { noDate: true, project, assignee, limit: 200 })]);
  const near = addDays(today, 14);
  const groups = new Map<string, typeof later.items>();
  for (const task of later.items) {
    const day = task.dueDay!;
    const title = day <= near ? `${dueWords(day, today) ? `${dueWords(day, today)}, ` : ""}${dayLabel(day)}` : new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
    groups.set(title, [...(groups.get(title) ?? []), task]);
  }
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Upcoming" description="What is due after today, and what has no date." actions={act && <LinkButton variant="primary" icon="plus" href="/tasks/new">New task</LinkButton>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        <ListFilters path="/tasks/upcoming" project={project} person={assignee} projects={page.projectChoices} people={page.workers} />
        {[...groups].map(([title, tasks]) => <Card key={title} flush title={title}><TaskList tasks={tasks} today={today} act={act} label={title} /></Card>)}
        {later.total > later.items.length && <p className="ui-muted">The first {later.items.length} of {later.total} are shown.</p>}
        {undated.items.length > 0 && <Card flush title={`No date (${undated.total})`}><TaskList tasks={undated.items} today={today} act={act} label="No date" /></Card>}
        {later.total + undated.total === 0 && <EmptyState icon="calendar" title="Nothing coming up" description={project || assignee ? "No open task fits what you chose above." : "Tasks with a later date, or without one, show up here."} />}
      </Stack>
    </>
  );
}
