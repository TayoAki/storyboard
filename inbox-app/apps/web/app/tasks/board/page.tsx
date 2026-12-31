import type { TaskStatus } from "@app/core";
import { listTasks, type Task } from "@app/db";
import { Board } from "@/components/tasks/Board";
import { TASK_LINKS } from "@/components/tasks/links";
import { one, tasksPage, type SearchParams } from "@/components/tasks/load";
import { ListFilters } from "@/components/tasks/quick";
import { LinkButton, PageHeader, SectionNav, Stack, WidePage } from "@/components/ui";

export const dynamic = "force-dynamic";
const PER_COLUMN = 40;

export default async function BoardPage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId } = page;
  const params = await searchParams;
  const [project, assignee] = [one(params.project), one(params.person)];
  const statuses: TaskStatus[] = ["todo", "doing", "waiting", "done"];
  const found = await Promise.all(statuses.map((status) => listTasks(db, accountId, { view: status === "done" ? "done" : "open", status, project, assignee, limit: status === "done" ? 10 : PER_COLUMN })));
  const by = <T,>(pick: (list: { items: Task[]; total: number }) => T) => Object.fromEntries(statuses.map((status, index) => [status, pick(found[index]!)])) as Record<TaskStatus, T>;
  return (
    <WidePage>
      <PageHeader eyebrow="Tasks" title="Board" description="Every open task by how far it is." actions={page.act && <LinkButton variant="primary" icon="plus" href="/tasks/new">New task</LinkButton>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={4}>
        <ListFilters path="/tasks/board" project={project} person={assignee} projects={page.projectChoices} people={page.workers} />
        <Board columns={by((list) => list.items)} more={by((list) => list.total - list.items.length)} today={page.today} act={page.act} />
      </Stack>
    </WidePage>
  );
}
