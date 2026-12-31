import { dayLabel, TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, taskReminderLabel } from "@app/core";
import { getTask, getTaskSettings, listTaskEvents, listTaskSteps, mailReaderFor } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TASK_LINKS, taskHref } from "@/components/tasks/links";
import { tasksPage } from "@/components/tasks/load";
import { DeleteTaskButton, EmailAfter, StatusControls, StepsCard } from "@/components/tasks/TaskControls";
import { dueText, eventText, isOverdue, minutesText, repeatText, SOURCE_TEXT } from "@/components/tasks/words";
import { messageHref } from "@/components/mail/types";
import { Badge, Card, CodeBlock, DateTime, DescriptionList, LinkButton, PageHeader, Row, SectionNav, Stack, Timeline, TimelineItem } from "@/components/ui";

export const dynamic = "force-dynamic";
const EXCERPT = 1200;

/** One task with its email, steps and history. */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await tasksPage();
  if (!page) return null;
  const { db, accountId, today, act } = page;
  const task = await getTask(db, accountId, decodeURIComponent((await params).id));
  if (!task) notFound();
  const [steps, events, settings, message] = await Promise.all([
    listTaskSteps(db, accountId, task.id), listTaskEvents(db, accountId, task.id), getTaskSettings(db, accountId),
    // Read live, so an email that was deleted is not kept here.
    task.messageId ? (async () => mailReaderFor(db, page.account).getMessage(task.messageId!))().catch(() => null) : null,
  ]);
  const done = task.status === "done";
  const lastDone = events.find((event) => event.kind === "done" || event.kind === "skipped")?.at;
  const archived = events.some((event) => event.kind === "email_archived" && (!lastDone || event.at >= lastDone));
  const text = message?.bodyText.trim() ?? "";
  return (
    <>
      <PageHeader eyebrow="Task" title={task.title} actions={act && <><LinkButton icon="edit" href={`${taskHref(task.id)}/edit`}>Edit</LinkButton><DeleteTaskButton task={{ id: task.id, title: task.title, repeat: task.repeat, status: task.status }} /></>} />
      <SectionNav label="Tasks" links={TASK_LINKS} />
      <Stack gap={5}>
        {act && <StatusControls task={task} />}
        {done && act && task.threadId && !task.skipped && <EmailAfter task={{ id: task.id, messageId: task.messageId }} archived={archived} />}
        <Card>
          <DescriptionList items={[
            { term: "Status", detail: <Row gap={2}><Badge tone={done ? "good" : "neutral"}>{task.skipped ? "Skipped" : TASK_STATUS_LABEL[task.status]}</Badge>{task.doneAt && <span className="ui-muted"><DateTime value={task.doneAt} />{task.doneBy ? `, ${task.doneBy}` : ""}</span>}</Row> },
            { term: "Due", detail: task.dueDay ? <>{dayLabel(task.dueDay)}{task.dueTime ? `, ${task.dueTime}` : ""} {isOverdue(task, today) && <Badge tone="bad">{dueText({ ...task, dueTime: null }, today)}</Badge>}</> : "No date" },
            ...(task.planDay ? [{ term: "Planned for", detail: dayLabel(task.planDay) }] : []),
            ...(task.remind !== "none" ? [{ term: "Reminder", detail: <>{taskReminderLabel(task.remind, settings.remindTime)}{task.remindAt && <div className="ui-muted"><DateTime value={task.remindAt} />{task.reminded ? ", passed" : ""}</div>}</> }] : []),
            ...(task.repeat ? [{ term: "Repeats", detail: repeatText(task.repeat) }] : []),
            { term: "Project", detail: task.projectId ? <Link href={`/tasks/projects/${task.projectId}`}>{task.projectName}</Link> : "None" },
            { term: "Who does it", detail: task.assigneeName ?? (task.wasWith ? `Nobody. It was ${task.wasWith}’s, who no longer works in this mailbox` : "Nobody yet") },
            { term: "Priority", detail: TASK_PRIORITY_LABEL[task.priority] },
            ...(task.minutes ? [{ term: "Takes about", detail: minutesText(task.minutes) }] : []),
            { term: "Where it came from", detail: <>{SOURCE_TEXT(task)}, <DateTime value={task.createdAt} /></> },
          ]} />
        </Card>
        {task.notes && <Card title="Notes"><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{task.notes}</div></Card>}
        <StepsCard taskId={task.id} steps={steps} act={act && !done} />
        {task.messageId && (
          <Card title="The email" description={<>From {message ? message.from.name || message.from.email : task.emailFrom}{message && <>, <DateTime value={message.receivedAt} /></>}</>} actions={message && <LinkButton size="sm" icon="mail" href={messageHref(task.messageId)}>Open it</LinkButton>}>
            <Stack gap={3}>
              <strong style={{ overflowWrap: "anywhere" }}>{(message?.subject ?? task.emailSubject) || "(no subject)"}</strong>
              {task.quote && <blockquote style={{ margin: 0, paddingLeft: "var(--s-3)", borderLeft: "3px solid var(--line)", overflowWrap: "anywhere" }}>{task.quote}</blockquote>}
              {message ? text && <CodeBlock>{text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text}</CodeBlock> : <span className="ui-muted">The email is no longer in the mailbox, or it cannot be read right now.</span>}
            </Stack>
          </Card>
        )}
        <Card title="History"><Timeline>{events.map((event) => <TimelineItem key={event.id} title={eventText(event)} time={<>{event.actorName ? `${event.actorName}, ` : ""}<DateTime value={event.at} /></>} />)}</Timeline></Card>
      </Stack>
    </>
  );
}
