import { listTasks } from "@app/db";
import Link from "next/link";
import { TASK_LINKS, taskHref } from "@/components/tasks/links";
import { one, pageNumber, tasksPage, type SearchParams } from "@/components/tasks/load";
import { PutAwayButton } from "@/components/tasks/TaskControls";
import { Badge, ButtonGroup, Card, DateTime, EmptyState, LinkButton, PageHeader, Pagination, SectionNav, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PER_PAGE = 40;

/** What is finished, and, with ?show=archive, what has been put away. */
export default async function DonePage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const params = await searchParams;
  const archive = one(params.show) === "archive";
  const number = pageNumber(params.page);
  const { items, total } = await listTasks(page.db, page.accountId, { view: archive ? "archived" : "done", limit: PER_PAGE, offset: (number - 1) * PER_PAGE });
  const address = (next: number) => `/tasks/done?${new URLSearchParams({ ...(archive ? { show: "archive" } : {}), page: String(next) })}`;
  return (
    <>
      <PageHeader eyebrow="Tasks" title={archive ? "Archive" : "Done"} description={archive ? "Finished tasks you put away. Search still finds them." : "Finished tasks, the latest first. Open one to start it again."} actions={page.act && !archive && total > 0 && <PutAwayButton count={total} />} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={4}>
        <div><ButtonGroup label="Which tasks">
          <LinkButton href="/tasks/done" variant={archive ? "secondary" : "primary"} aria-current={archive ? undefined : "page"}>Done</LinkButton>
          <LinkButton href="/tasks/done?show=archive" variant={archive ? "primary" : "secondary"} aria-current={archive ? "page" : undefined}>Archive</LinkButton>
        </ButtonGroup></div>
        {items.length === 0 ? <EmptyState icon={archive ? "archive" : "check"} title={archive ? "Nothing put away" : "Nothing finished yet"} /> : (
          <Card flush footer={<Pagination page={number} pageCount={Math.max(1, Math.ceil(total / PER_PAGE))} hrefFor={address} summary={`${total} ${total === 1 ? "task" : "tasks"}`} />}>
            <SimpleTable caption={archive ? "Tasks put away" : "Finished tasks"} columns={[{ header: "Task" }, { header: "Finished" }, { header: "" }]} rows={items.map((task) => ({ key: task.id, cells: [
              <span key="t"><Link href={taskHref(task.id)}>{task.title}</Link> {task.skipped && <Badge>Skipped</Badge>}{task.projectName && <div className="ui-muted">{task.projectName}</div>}</span>,
              <span key="d">{task.doneAt && <DateTime value={task.doneAt} />}{task.doneBy && <div className="ui-muted">{task.doneBy}</div>}</span>,
              page.act && !archive ? <PutAwayButton key="a" id={task.id} /> : null,
            ] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
