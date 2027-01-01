import type { TaskProject } from "@app/db";
import { countProjectMail, countWaitingThreads, getProjectSettings, latestProjectRun, listFilingQuestions, listLatelyFiled, unreadProjectThreads } from "@app/db";
import Link from "next/link";
import { ColorDot } from "@/components/calendar/Views";
import { HelpLink } from "@/components/help/HelpLink";
import { Conversations } from "@/components/projects/Conversations";
import { ProjectGrid } from "@/components/projects/ProjectGrid";
import { Refresh } from "@/components/projects/Refresh";
import { FilingSettings } from "@/components/projects/Settings";
import { tasksPage } from "@/components/tasks/load";
import { NewProjectButton } from "@/components/tasks/ProjectForms";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Projects · Inbox app" };

export default async function ProjectsPage() {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, act, manage, today } = page;
  const [counts, settings, questions, lately, last, waiting, unread] = await Promise.all([
    countProjectMail(db, accountId), getProjectSettings(db, accountId), listFilingQuestions(db, accountId), listLatelyFiled(db, accountId), latestProjectRun(db, accountId, "file"), countWaitingThreads(db, accountId), unreadProjectThreads(db, accountId),
  ]);
  const withCounts = (project: TaskProject) => ({ ...project, threads: counts[project.id]?.threads ?? 0, files: counts[project.id]?.files ?? 0 });
  const open = page.projects.filter((project) => !project.archived).map(withCounts);
  const archived = page.projects.filter((project) => project.archived).map(withCounts);
  const choices = open.map(({ id, name, color }) => ({ id, name, color }));
  return (
    <>
      <PageHeader title="Projects" description="Everything about one piece of work in one place: its conversations, its files and its tasks." actions={<Row gap={2}><HelpLink article="projects" />{manage && open.length > 0 && <LinkButton href="/projects/setup" icon="zap">Suggest projects</LinkButton>}{act && <NewProjectButton />}</Row>} />
      {(unread.length > 0 || (waiting > 0 && last?.status !== "failed")) && <Refresh />}
      <Stack gap={6}>
        {waiting > 0 && last?.status !== "failed" && <Alert tone="info">{waiting === 1 ? "1 conversation is" : `${waiting} conversations are`} waiting to be filed.</Alert>}
        {open.length === 0
          ? <EmptyState icon="grid" title="No projects yet" description={manage ? "Let the AI read your recent email and suggest a short list. You approve it before anything is made." : "Make one, then put conversations and tasks in it."} action={manage && <LinkButton variant="primary" href="/projects/setup" icon="zap">Suggest projects</LinkButton>} />
          : <ProjectGrid projects={open} today={today} act={act} />}
        {questions.length > 0 && <Card flush title={`Where do these belong? (${questions.length})`} description="The AI was not sure. Your answer also teaches it."><Conversations mode="question" threads={questions} projects={choices} act={act} /></Card>}
        {lately.length > 0 && <Card flush title="Filed lately" description="By the AI. Put anything elsewhere that is in the wrong place."><Conversations mode="lately" threads={lately} projects={choices} act={act} /></Card>}
        {open.length > 0 && <FilingSettings auto={settings.auto} naming={settings.naming} manage={manage} act={act} problem={settings.auto && last?.status === "failed" ? last.error : null} />}
        {archived.length > 0 && (
          <Card flush title="Archive" description="Finished projects, with everything that was in them. New email is not filed here.">
            <ul className="project-list">
              {archived.map((project) => (
                <li key={project.id}><div className="project-list-main"><ColorDot color={project.color} /> <Link href={`/projects/${encodeURIComponent(project.id)}`}>{project.name}</Link></div><span className="ui-muted">{project.threads === 1 ? "1 conversation" : `${project.threads} conversations`}, {project.files === 1 ? "1 file" : `${project.files} files`}</span></li>
              ))}
            </ul>
          </Card>
        )}
      </Stack>
    </>
  );
}
