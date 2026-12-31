import { taskTitle } from "@app/core";
import { EMPTY_TASK, fieldsFromTemplate, getTaskSettings, getTaskSuggestion, getTaskTemplate, listTasks, listTaskTemplates, mailReaderFor, type TaskFields } from "@app/db";
import Link from "next/link";
import { taskHref, TASK_LINKS } from "@/components/tasks/links";
import { one, tasksPage, type SearchParams } from "@/components/tasks/load";
import { TemplatePicker } from "@/components/tasks/quick";
import { TaskForm } from "@/components/tasks/TaskForm";
import { Alert, ErrorState, LinkButton, PageHeader, SectionNav, Stack } from "@/components/ui";
import { messageHref } from "@/components/mail/types";

export const dynamic = "force-dynamic";

/** A new task: empty, about an email (?message=), from a suggestion (?suggestion=), or from a template (?template=). */
export default async function NewTaskPage({ searchParams }: SearchParams) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId } = page;
  const params = await searchParams;
  const [messageId, suggestionId, templateId] = [one(params.message), one(params.suggestion), one(params.template)];
  const header = <><PageHeader eyebrow="Tasks" title="New task" /><SectionNav label="Tasks" links={TASK_LINKS} /></>;
  if (!page.act) return <>{header}<Alert tone="info">You can look at tasks here, but not make them.</Alert></>;

  const suggestion = suggestionId ? await getTaskSuggestion(db, accountId, suggestionId) : null;
  if (suggestionId && suggestion?.status !== "open") {
    return <>{header}<ErrorState title={suggestion ? "Already decided" : "That suggestion was not found"} message={suggestion?.taskId ? "A task was made from this suggestion." : "It may have been turned down."} action={suggestion?.taskId ? <LinkButton href={taskHref(suggestion.taskId)}>Open the task</LinkButton> : <LinkButton href="/tasks/suggestions">Suggestions</LinkButton>} /></>;
  }
  const message = messageId ? await (async () => mailReaderFor(db, page.account).getMessage(messageId))().catch(() => null) : null;
  if (messageId && !message) return <>{header}<ErrorState title="That email was not found" message="It may have been deleted, or it belongs to another mailbox." action={<LinkButton href="/mail">Mail</LinkButton>} /></>;

  const [template, templates, settings, already] = await Promise.all([
    templateId ? getTaskTemplate(db, accountId, templateId) : null, listTaskTemplates(db, accountId), getTaskSettings(db, accountId), message ? listTasks(db, accountId, { view: "all", messageId: message.id, limit: 5 }) : null,
  ]);
  const plain = message ? taskTitle(template?.title, message) : (suggestion?.title ?? (template?.title.replace(/\{(subject|sender)\}/gi, "").trim() || template?.name || ""));
  const base: TaskFields = template ? fieldsFromTemplate(template, page.today, plain) : { ...EMPTY_TASK, title: plain };
  const initial = { ...base, title: suggestion?.title ?? base.title, dueDay: suggestion?.dueDay ?? base.dueDay };
  const about = message ? { from: message.from.name || message.from.email, subject: message.subject, id: message.id } : suggestion ? { from: suggestion.emailFrom, subject: suggestion.emailSubject, id: suggestion.messageId } : null;
  const keep: Record<string, string> = message ? { message: message.id } : suggestion ? { suggestion: suggestion.id } : {};
  return (
    <>
      {header}
      <Stack gap={5}>
        {about && <Alert tone="info" title="About an email">From {about.from}: <Link href={messageHref(about.id)}>{about.subject || "(no subject)"}</Link>. The task keeps a link to it. The email itself does not change.</Alert>}
        {already && already.items.length > 0 && <Alert tone="warn" title="There is already a task for this email">{already.items.map((task) => <div key={task.id}><Link href={taskHref(task.id)}>{task.title}</Link>{task.status === "done" ? ", done" : ""}</div>)}</Alert>}
        <TemplatePicker templates={templates.map(({ id, name }) => ({ id, name }))} value={template?.id} keep={keep} />
        <TaskForm key={template?.id ?? "none"} initial={initial} steps={template?.steps} projects={page.projectChoices} people={page.workers} remindTime={settings.remindTime} hasChannel={settings.channelId !== null}
          messageId={message?.id} suggestionId={suggestion?.id} fromTemplate={Boolean(template)} back={about ? messageHref(about.id) : "/tasks"} />
      </Stack>
    </>
  );
}
