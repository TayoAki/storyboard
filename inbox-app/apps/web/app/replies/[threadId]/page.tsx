import { dueAt, findReplyThread, getDb, getReminderSettings, isSnoozed, labelsOnThread, listReplyEvents } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { CLOSED_TEXT, eventLine, STATE_TEXT, STATE_TONE } from "@/components/replies/history";
import { Badge, Card, DateTime, DescriptionList, LinkButton, PageHeader, RelativeTime, Section, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** One conversation: its status now, and how it got there. Accepts the tracker's id or the mailbox's conversation id. */
export default async function ReplyHistoryPage({ params }: { params: Promise<{ threadId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const thread = await findReplyThread(db, account.id, decodeURIComponent((await params).threadId));
  if (!thread) notFound();
  const [events, labels, reminders] = await Promise.all([listReplyEvents(db, account.id, thread.id), labelsOnThread(db, thread.id), getReminderSettings(db, account.id)]);
  const due = dueAt({ state: thread.state, since: thread.since, snoozedUntil: thread.snoozed_until }, reminders);
  const label = labels.find((entry) => entry.state === "on");
  const why = thread.state === "closed" ? (CLOSED_TEXT[thread.closed_reason ?? ""] ?? thread.reason) : thread.state === "unclassified" ? "The AI could not check the last email." : thread.reason;

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader eyebrow="Conversation" title={thread.subject || "(no subject)"} description={`With ${thread.contact_name ? `${thread.contact_name}, ` : ""}${thread.contact_email}`} actions={<LinkButton href="/replies">Back to replies</LinkButton>} />
      <Stack gap={6}>
        <Card title="Now">
          <DescriptionList
            items={[
              { term: "Status", detail: <Badge tone={STATE_TONE[thread.state]}>{STATE_TEXT[thread.state]}</Badge> },
              { term: "Why", detail: why ?? "No reason was recorded" },
              { term: "Since", detail: <><DateTime value={thread.since} /> (<RelativeTime value={thread.since} />)</> },
              ...(isSnoozed(thread.snoozed_until, new Date()) ? [{ term: "Snoozed until", detail: <DateTime value={thread.snoozed_until!} /> }] : []),
              ...(due ? [{ term: "Reminder", detail: due <= new Date() ? <Badge tone="warn" icon="clock">Due</Badge> : <>Due <DateTime value={due} /></> }] : []),
              { term: "Label in your mailbox", detail: label ? <Badge icon="tag">{label.label}</Badge> : "None from this app" },
            ]}
          />
        </Card>
        <Section title="History" description="Each change and what caused it, newest first.">
          <Card>
            <Timeline>
              {[...events].reverse().map((event) => {
                const line = eventLine(event);
                return (
                  <TimelineItem key={event.id} title={line.title} tone={line.tone} icon={line.icon} time={<DateTime value={event.createdAt} />}>
                    {event.reason}
                    {typeof event.detail.until === "string" && <> until <DateTime value={event.detail.until} /></>}
                    {event.kind === "started" && <div className="ui-muted">What happened before this was not recorded.</div>}
                  </TimelineItem>
                );
              })}
            </Timeline>
          </Card>
        </Section>
      </Stack>
    </>
  );
}
