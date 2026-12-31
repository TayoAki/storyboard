import { getTask, getTaskSettings, type TaskFields } from "@app/db";
import { notFound } from "next/navigation";
import { TASK_LINKS, taskHref } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { TaskForm } from "@/components/tasks/TaskForm";
import { Alert, PageHeader, SectionNav } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await tasksPage();
  if (!page) return null;
  const [task, settings] = await Promise.all([getTask(page.db, page.accountId, decodeURIComponent((await params).id)), getTaskSettings(page.db, page.accountId)]);
  if (!task) notFound();
  const initial: TaskFields = {
    title: task.title, notes: task.notes, priority: task.priority, projectId: task.projectId, assigneeId: task.assigneeId, dueDay: task.dueDay, dueTime: task.dueTime, planDay: task.planDay, minutes: task.minutes,
    remind: task.remind, remindDay: task.remindDay, remindTime: task.remindTime, repeat: task.repeat,
  };
  // A closed project or a person who left stays shown on a task that has them, so saving something else does not take them away.
  const projects = [...page.projectChoices, ...(task.projectId && !page.projectChoices.some((one) => one.id === task.projectId) ? [{ id: task.projectId, name: `${task.projectName} (closed)` }] : [])];
  const people = [...page.workers, ...(task.assigneeId && !page.workers.some((one) => one.id === task.assigneeId) ? [{ id: task.assigneeId, name: `${task.assigneeName} (left)` }] : [])];
  return (
    <>
      <PageHeader eyebrow="Task" title={`Edit “${task.title}”`} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      {page.act ? <TaskForm id={task.id} initial={initial} projects={projects} people={people} remindTime={settings.remindTime} hasChannel={settings.channelId !== null} back={taskHref(task.id)} repeating={task.repeat !== null} /> : <Alert tone="info">You can look at tasks here, but not change them.</Alert>}
    </>
  );
}
