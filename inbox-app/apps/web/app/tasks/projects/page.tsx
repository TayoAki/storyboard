import { dayLabel } from "@app/core";
import type { TaskProject } from "@app/db";
import Link from "next/link";
import { ColorDot } from "@/components/calendar/Views";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { NewProjectButton } from "@/components/tasks/ProjectForms";
import { Badge, Card, EmptyState, Grid, PageHeader, ProgressBar, Row, Section, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

function ProjectCard({ project, today }: { project: TaskProject; today: string }) {
  const total = project.open + project.done;
  return (
    <Card title={<Row gap={2}><ColorDot color={project.color} /><Link href={`/tasks/projects/${project.id}`}>{project.name}</Link></Row>}>
      <Stack gap={3}>
        {total === 0 ? <span className="ui-muted">No tasks yet</span> : <ProgressBar label={`${project.done} of ${total} done`} value={project.done} max={total} />}
        <Row gap={2}>
          {project.overdue > 0 && <Badge tone="bad">{project.overdue} overdue</Badge>}
          {project.dueDay && <Badge tone={!project.archived && project.open > 0 && project.dueDay < today ? "bad" : "neutral"} icon="calendar">Finished by {dayLabel(project.dueDay)}</Badge>}
          {project.nextDue && <span className="ui-muted">Next: {dayLabel(project.nextDue, false)}</span>}
        </Row>
      </Stack>
    </Card>
  );
}

export default async function ProjectsPage() {
  const page = await tasksPage();
  if (!page) return null;
  const [open, closed] = [page.projects.filter((project) => !project.archived), page.projects.filter((project) => project.archived)];
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Projects" description="Tasks that belong together, and how far each project is." actions={page.act && <NewProjectButton />} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={6}>
        {open.length === 0 ? <EmptyState icon="grid" title="No open projects" description="Make one, then choose it on a task or in a template." /> : <Grid min={280}>{open.map((project) => <ProjectCard key={project.id} project={project} today={page.today} />)}</Grid>}
        {closed.length > 0 && <Section title="Closed"><Grid min={280}>{closed.map((project) => <ProjectCard key={project.id} project={project} today={page.today} />)}</Grid></Section>}
      </Stack>
    </>
  );
}
