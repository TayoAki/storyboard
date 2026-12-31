import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, TASK_STATUSES, type TaskPriority, type TaskStatus } from "@app/core";
import { listTasks } from "@app/db";
import { TASK_LINKS } from "@/components/tasks/links";
import { one, pageNumber, tasksPage, type SearchParams } from "@/components/tasks/load";
import { TaskList } from "@/components/tasks/TaskList";
import { Button, Card, EmptyState, Field, Grid, Input, PageHeader, Pagination, SectionNav, Select, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PER_PAGE = 30;

export default async function SearchTasksPage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const params = await searchParams;
  const [q, project, person] = [one(params.q)?.slice(0, 200) ?? "", one(params.project), one(params.person)];
  const status = TASK_STATUSES.find((value) => value === one(params.status)) as TaskStatus | undefined;
  const priority = TASK_PRIORITIES.find((value) => value === one(params.priority)) as TaskPriority | undefined;
  const number = pageNumber(params.page);
  const asked = Boolean(q || project || person || status || priority);
  const found = asked ? await listTasks(page.db, page.accountId, { view: "all", q, project, assignee: person, status, priority, limit: PER_PAGE, offset: (number - 1) * PER_PAGE }) : null;
  const address = (next: number) => `/tasks/search?${new URLSearchParams(Object.entries({ q, project, person, status, priority, page: String(next) }).filter((entry): entry is [string, string] => Boolean(entry[1])))}`;
  const all = { value: "", label: "Any" };
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Search tasks" description="Looks in titles, notes, steps, and the sender and subject of the email. Finished and put-away tasks too." />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        <form action="/tasks/search">
          <Stack gap={4}>
            <Field label="Words"><Input name="q" type="search" defaultValue={q} maxLength={200} /></Field>
            <Grid min={160}>
              <Field label="Status"><Select name="status" defaultValue={status ?? ""} options={[all, ...TASK_STATUSES.map((value) => ({ value, label: TASK_STATUS_LABEL[value] }))]} /></Field>
              <Field label="Project"><Select name="project" defaultValue={project ?? ""} options={[all, { value: "none", label: "No project" }, ...page.projects.map((entry) => ({ value: entry.id, label: entry.name }))]} /></Field>
              <Field label="Person"><Select name="person" defaultValue={person ?? ""} options={[all, { value: "none", label: "Nobody" }, ...page.workers.map((entry) => ({ value: entry.id, label: entry.name }))]} /></Field>
              <Field label="Priority"><Select name="priority" defaultValue={priority ?? ""} options={[all, ...TASK_PRIORITIES.map((value) => ({ value, label: TASK_PRIORITY_LABEL[value] }))]} /></Field>
            </Grid>
            <div><Button type="submit" variant="primary" icon="search">Search</Button></div>
          </Stack>
        </form>
        {found && (found.total === 0 ? <EmptyState icon="search" title="No tasks found" description="Try fewer words, or leave the other choices open." /> : (
          <Card flush footer={<Pagination page={number} pageCount={Math.max(1, Math.ceil(found.total / PER_PAGE))} hrefFor={address} summary={`${found.total} ${found.total === 1 ? "task" : "tasks"}`} />}>
            <TaskList tasks={found.items} today={page.today} act={page.act} label="Tasks found" />
          </Card>
        ))}
      </Stack>
    </>
  );
}
