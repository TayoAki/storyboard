import { dayLabel } from "@app/core";
import { listTasks, listTaskSuggestions } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { QuickAdd } from "@/components/tasks/quick";
import { TaskSampleButton } from "@/components/tasks/TaskControls";
import { TaskList } from "@/components/tasks/TaskList";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** What needs doing today: late, due, planned, and what a reminder has come for. */
export default async function TodayPage() {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act } = page;
  const [due, all, suggestions] = await Promise.all([listTasks(db, accountId, { forDay: today, limit: 500 }), listTasks(db, accountId, { limit: 500 }), listTaskSuggestions(db, accountId)]);
  const late = due.items.filter((task) => task.dueDay !== null && task.dueDay < today);
  const now = due.items.filter((task) => task.dueDay === today);
  const planned = due.items.filter((task) => task.dueDay === null || task.dueDay > today);
  const shown = new Set(due.items.map((task) => task.id));
  const reminded = all.items.filter((task) => task.reminded && !shown.has(task.id));
  const groups = [{ title: "Overdue", tasks: late }, { title: "Due today", tasks: now }, { title: "Planned for today or earlier", tasks: planned }, { title: "Reminders", tasks: reminded }].filter((group) => group.tasks.length > 0);
  return (
    <>
      <PageHeader title="Tasks" description={`Today, ${dayLabel(today)}.`} actions={<><HelpLink article="tasks" />{act && <LinkButton variant="primary" icon="plus" href="/tasks/new">New task</LinkButton>}</>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        {suggestions.length > 0 && <Alert tone="info" title={suggestions.length === 1 ? "The AI found something you may have to do" : `The AI found ${suggestions.length} things you may have to do`} actions={<LinkButton size="sm" href="/tasks/suggestions">Look at them</LinkButton>}>Nothing becomes a task until you say so.</Alert>}
        {act && <QuickAdd fields={{ dueDay: today }} label="Add a task for today" />}
        {groups.map((group) => <Card key={group.title} flush title={`${group.title} (${group.tasks.length})`}><TaskList tasks={group.tasks} today={today} act={act} label={group.title} /></Card>)}
        {groups.length === 0 && (
          <EmptyState icon="check" title={all.total === 0 ? "No tasks yet" : "Nothing left for today"} description={all.total === 0 ? "Add one above, press “Make a task” on an email, or let a rule make them." : `${all.total === 1 ? "1 task is" : `${all.total} tasks are`} open for later.`}
            action={<Row>{all.total > 0 && <LinkButton href="/tasks/upcoming">See what is coming</LinkButton>}{act && page.sandbox && all.total === 0 && <TaskSampleButton />}</Row>} />
        )}
      </Stack>
    </>
  );
}
