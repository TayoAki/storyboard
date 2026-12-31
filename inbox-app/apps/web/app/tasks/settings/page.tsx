import { getTaskSettings, listChannels } from "@app/db";
import { TASK_LINKS } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { TaskSettingsForm } from "@/components/tasks/SettingsForm";
import { HelpLink } from "@/components/help/HelpLink";
import { PageHeader, SectionNav } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function TaskSettingsPage() {
  const page = await tasksPage();
  if (!page) return null;
  const [settings, channels] = await Promise.all([getTaskSettings(page.db, page.accountId), listChannels(page.db, page.accountId)]);
  return (
    <>
      <PageHeader eyebrow="Tasks" title="Task settings" description="Where reminders go, and whether the AI may suggest tasks." actions={<HelpLink article="task-reminders" />} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <TaskSettingsForm initial={settings} channels={channels.map(({ id, name, status }) => ({ id, name: status === "active" ? name : `${name} (${status === "paused" ? "paused" : "not ready"})` }))} zone={page.zone} act={page.manage} />
    </>
  );
}
