import { dayLabel } from "@app/core";
import { getTaskProject, listProjectFiles, listProjectThreads, listTasks } from "@app/db";
import { notFound } from "next/navigation";
import { ColorDot } from "@/components/calendar/Views";
import { Conversations } from "@/components/projects/Conversations";
import { ProjectFiles } from "@/components/projects/Files";
import { tasksPage } from "@/components/tasks/load";
import { ProjectControls } from "@/components/tasks/ProjectForms";
import { QuickAdd } from "@/components/tasks/quick";
import { TaskList } from "@/components/tasks/TaskList";
import { Badge, Card, EmptyState, PageHeader, ProgressBar, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Project · Inbox app" };

const MAX_SHOWN = 200;

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act, manage } = page;
  const project = await getTaskProject(db, accountId, decodeURIComponent((await params).id), today);
  if (!project) notFound();
  const [threads, files, open, done] = await Promise.all([
    listProjectThreads(db, accountId, project.id, MAX_SHOWN), listProjectFiles(db, accountId, project),
    listTasks(db, accountId, { project: project.id, limit: 500 }), listTasks(db, accountId, { view: "all", status: "done", project: project.id, limit: 100 }),
  ]);
  const total = project.open + project.done;
  const choices = page.projects.filter((entry) => !entry.archived || entry.id === project.id).map(({ id, name, color }) => ({ id, name, color }));
  return (
    <>
      <PageHeader eyebrow="Project" title={<Row gap={2}><ColorDot color={project.color} />{project.name}</Row>} description={project.notes || undefined}
        actions={act && <ProjectControls id={project.id} archived={project.archived} pinned={project.pinned} open={project.open} initial={{ name: project.name, notes: project.notes, color: project.color, dueDay: project.dueDay }} />} />
      <Stack gap={5}>
        {(project.archived || project.dueDay || project.overdue > 0) && (
          <Row gap={2}>
            {project.archived && <Badge icon="archive">Archived</Badge>}
            {project.dueDay && <Badge icon="calendar" tone={!project.archived && project.open > 0 && project.dueDay < today ? "bad" : "neutral"}>Finished by {dayLabel(project.dueDay)}</Badge>}
            {project.overdue > 0 && <Badge tone="bad">{project.overdue} overdue</Badge>}
          </Row>
        )}
        <Card flush title={`Conversations (${threads.length === MAX_SHOWN ? `newest ${MAX_SHOWN}` : threads.length})`}>
          {threads.length ? <Conversations mode="project" threads={threads} projects={choices} act={act} /> : <EmptyState compact icon="mail" title="No conversations yet" description="Open an email and choose “Add to a project”." />}
        </Card>
        <Card flush title={`Files (${files.length})`}>
          {files.length ? <ProjectFiles projectId={project.id} files={files} act={act} keep={manage} /> : <EmptyState compact icon="download" title="No files yet" description="Files that come with these conversations are listed here, under clear names." />}
        </Card>
        <Card flush title={`Tasks (${open.total} open)`}>
          <Stack gap={3}>
            {(total > 0 || (act && !project.archived)) && (
              <div style={{ padding: "var(--s-3) var(--s-4) 0" }}>
                <Stack gap={3}>
                  {total > 0 && <ProgressBar label={`${project.done} of ${total} done`} value={project.done} max={total} />}
                  {act && !project.archived && <QuickAdd fields={{ projectId: project.id }} label="Add a task to this project" />}
                </Stack>
              </div>
            )}
            {open.items.length ? <TaskList tasks={open.items} today={today} act={act} label="Open tasks" hide={["project"]} /> : <EmptyState compact title="Nothing open" />}
          </Stack>
        </Card>
        {done.items.length > 0 && <Card flush title={`Done (${done.total})`}><TaskList tasks={done.items} today={today} act={false} label="Finished tasks" hide={["project", "due"]} /></Card>}
      </Stack>
    </>
  );
}
