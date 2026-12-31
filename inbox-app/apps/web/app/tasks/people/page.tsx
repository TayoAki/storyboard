import { listTasks } from "@app/db";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { PersonSelect } from "@/components/tasks/quick";
import { TaskList } from "@/components/tasks/TaskList";
import { Alert, Card, EmptyState, LinkButton, PageHeader, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Who has what. Tasks of someone who left stand first, under nobody. */
export default async function PeoplePage() {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act, workers } = page;
  const { items, total } = await listTasks(db, accountId, { limit: 500 });
  const nobody = items.filter((task) => task.assigneeId === null).sort((a, b) => Number(b.wasWith !== null) - Number(a.wasWith !== null));
  const left = nobody.filter((task) => task.wasWith !== null);
  const groups = [{ id: "", name: "Nobody", tasks: nobody }, ...workers.map((person) => ({ id: person.id, name: person.id === page.userId ? `${person.name} (you)` : person.name, tasks: items.filter((task) => task.assigneeId === person.id) }))];
  const selects = (tasks: typeof items) => (act ? Object.fromEntries(tasks.map((task) => [task.id, <PersonSelect key={task.id} taskId={task.id} title={task.title} assigneeId={task.assigneeId} people={workers} />])) : undefined);
  return (
    <>
      <PageHeader eyebrow="Tasks" title="By person" description="Who does what in this mailbox." actions={<LinkButton icon="users" href="/team">Team</LinkButton>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        {left.length > 0 && <Alert tone="warn" title={left.length === 1 ? "1 task has nobody any more" : `${left.length} tasks have nobody any more`}>The person who had {left.length === 1 ? "it" : "them"} no longer works in this mailbox. Give {left.length === 1 ? "it" : "them"} to someone else.</Alert>}
        {groups.map((group) => (
          <Card key={group.id} flush title={`${group.name} (${group.tasks.length})`} description={group.tasks.some((task) => task.dueDay && task.dueDay < today) ? `${group.tasks.filter((task) => task.dueDay && task.dueDay < today).length} overdue` : undefined}>
            {group.tasks.length ? <TaskList tasks={group.tasks} today={today} act={act} label={`Tasks of ${group.name}`} hide={group.id ? ["person"] : undefined} end={selects(group.tasks)} /> : <EmptyState compact title="No open tasks" />}
          </Card>
        ))}
        {total > items.length && <p className="ui-muted">The first {items.length} of {total} open tasks are shown.</p>}
      </Stack>
    </>
  );
}
