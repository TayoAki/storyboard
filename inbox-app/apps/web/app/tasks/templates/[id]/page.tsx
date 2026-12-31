import { getTaskSettings, getTaskTemplate, type TaskTemplateInput } from "@app/db";
import { notFound } from "next/navigation";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { TemplateForm } from "@/components/tasks/TemplateForm";
import { Alert, PageHeader, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const EMPTY: TaskTemplateInput = { name: "", title: "", notes: "", priority: "normal", projectId: null, assigneeId: null, dueInDays: null, dueTime: null, remind: "none", minutes: null, steps: [] };

/** One template; /tasks/templates/new makes one. */
export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const page = await tasksPage();
  if (!page) return null;
  const id = decodeURIComponent((await params).id);
  const [found, settings] = await Promise.all([id === "new" ? null : getTaskTemplate(page.db, page.accountId, id), getTaskSettings(page.db, page.accountId)]);
  if (id !== "new" && !found) notFound();
  const initial: TaskTemplateInput = found
    ? { name: found.name, title: found.title, notes: found.notes, priority: found.priority, projectId: found.projectId, assigneeId: found.assigneeId, dueInDays: found.dueInDays, dueTime: found.dueTime, remind: found.remind, minutes: found.minutes, steps: found.steps }
    : EMPTY;
  const projects = [...page.projectChoices, ...(found?.projectId && !page.projectChoices.some((one) => one.id === found.projectId) ? [{ id: found.projectId, name: `${found.projectName} (closed)` }] : [])];
  return (
    <>
      <PageHeader eyebrow="Task template" title={found?.name ?? "New template"} description={found ? "Changes hold for tasks made from now on." : undefined} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        {found && found.rules.length > 0 && <Alert tone="info">Used by {found.rules.length === 1 ? "the rule" : "the rules"} {found.rules.map((rule) => `“${rule}”`).join(", ")}.</Alert>}
        {page.act ? <TemplateForm id={found?.id} initial={initial} projects={projects} people={page.workers} remindTime={settings.remindTime} rules={found?.rules} /> : <Alert tone="info">You can look at tasks here, but not change them.</Alert>}
      </Stack>
    </>
  );
}
