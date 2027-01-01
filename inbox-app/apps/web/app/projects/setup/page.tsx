import { latestProjectRun } from "@app/db";
import { ProjectSetup } from "@/components/projects/Setup";
import { tasksPage } from "@/components/tasks/load";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Suggest projects · Inbox app" };

export default async function ProjectSetupPage() {
  const page = await tasksPage();
  if (!page) return null;
  return (
    <>
      <PageHeader eyebrow="Projects" title="Suggest projects" description="A short list is easier to keep than a deep tree of folders. Rename, merge or leave out, then approve it once." />
      {page.manage ? <ProjectSetup initial={await latestProjectRun(page.db, page.accountId, "suggest")} /> : <EmptyState icon="lock" title="An admin sets this up" description="The owner or an admin of this mailbox can have the AI suggest projects." action={<LinkButton href="/projects">To the projects</LinkButton>} />}
    </>
  );
}
