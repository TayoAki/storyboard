import { dayLabel } from "@app/core";
import { getTaskProject, listTasks } from "@app/db";
import { notFound } from "next/navigation";
import { ColorDot } from "@/components/calendar/Views";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { ProjectControls } from "@/components/tasks/ProjectForms";
import { QuickAdd } from "@/components/tasks/quick";
import { TaskList } from "@/components/tasks/TaskList";
import { Badge, Card, EmptyState, PageHeader, ProgressBar, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act } = page;
  const project = await getTaskProject(db, accountId, decodeURIComponent((await params).id), today);
  if (!project) notFound();
  const [open, done] = await Promise.all([listTasks(db, accountId, { project: project.id, limit: 500 }), listTasks(db, accountId, { view: "all", status: "done", project: project.id, limit: 100 })]);
  const total = project.open + project.done;
  return (
    <>
      <PageHeader eyebrow="Project" title={<Row gap={2}><ColorDot color={project.color} />{project.name}</Row>} description={project.notes || undefined}
        actions={act && <ProjectControls id={project.id} archived={project.archived} open={project.open} initial={{ name: project.name, notes: project.notes, color: project.color, dueDay: project.dueDay }} />} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        <Card>
          <Stack gap={3}>
            {total > 0 ? <ProgressBar label={`${project.done} of ${total} done`} value={project.done} max={total} /> : <span className="ui-muted">No tasks yet</span>}
            <Row gap={2}>
              {project.archived && <Badge>Closed</Badge>}
              {project.dueDay && <Badge icon="calendar" tone={!project.archived && project.open > 0 && project.dueDay < today ? "bad" : "neutral"}>Finished by {dayLabel(project.dueDay)}</Badge>}
              {project.overdue > 0 && <Badge tone="bad">{project.overdue} overdue</Badge>}
            </Row>
          </Stack>
        </Card>
        {act && !project.archived && <QuickAdd fields={{ projectId: project.id }} label="Add a task to this project" />}
        <Card flush title={`Open (${open.total})`}>{open.items.length ? <TaskList tasks={open.items} today={today} act={act} label="Open tasks" hide={["project"]} /> : <EmptyState compact title="Nothing open" />}</Card>
        {done.items.length > 0 && <Card flush title={`Done (${done.total})`}><TaskList tasks={done.items} today={today} act={false} label="Finished tasks" hide={["project", "due"]} /></Card>}
      </Stack>
    </>
  );
}
