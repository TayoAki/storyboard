import { nextTaskDay, dayLabel } from "@app/core";
import { listTasks } from "@app/db";
import Link from "next/link";
import { TASK_LINKS, taskHref } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { dueText, repeatText } from "@/components/tasks/words";
import { Card, EmptyState, LinkButton, PageHeader, SectionNav, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Every task that comes back, with its rhythm and the date after this one. */
export default async function RepeatingPage() {
  const page = await tasksPage();
  if (!page) return null;
  const { items } = await listTasks(page.db, page.accountId, { repeating: true, limit: 500 });
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Repeating" description="Tasks that come back. One is open at a time; finishing or skipping it makes the next." actions={page.act && <LinkButton variant="primary" icon="plus" href="/tasks/new">New task</LinkButton>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      {items.length === 0 ? <EmptyState icon="refresh" title="Nothing repeats yet" description="Give a task a due date and choose how often it comes back." /> : (
        <Card flush>
          <SimpleTable caption="Repeating tasks" columns={[{ header: "Task" }, { header: "Repeats" }, { header: "Due now" }, { header: "The one after" }]} rows={items.map((task) => {
            const next = nextTaskDay({ repeat: task.repeat!, start: task.repeatStart!, day: task.repeatDay! }, page.today);
            return { key: task.id, cells: [
              <span key="t"><Link href={taskHref(task.id)}>{task.title}</Link>{(task.projectName || task.assigneeName) && <div className="ui-muted">{[task.projectName, task.assigneeName].filter(Boolean).join(", ")}</div>}</span>,
              repeatText(task.repeat!), dueText(task, page.today), next ? dayLabel(next) : "None, this is the last",
            ] };
          })} />
        </Card>
      )}
    </>
  );
}
