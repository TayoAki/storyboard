import { describeWait } from "@app/core";
import { getDb, getEnrollment } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { EnrollmentBadge, SendBadge } from "@/components/leads/bits";
import { EnrollmentActions, StopButton } from "@/components/leads/SequenceActions";
import { dayTime } from "@/components/people/format";
import { timezoneOf } from "@/components/people/page-data";
import { RightsNotice } from "@/components/people/RightsNotice";
import { Alert, Badge, Card, Collapsible, PageHeader, Row, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const text = { whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "var(--s-2)" } as const;

/** One person's way through a sequence: what they had, what is next, and what to decide. */
export default async function SequencePersonPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const [detail, tz] = await Promise.all([getEnrollment(getDb(), account.id, (await params).id), timezoneOf(account)]);
  if (!detail) notFound();
  const { person, steps, earlier, events } = detail;
  const live = ["active", "drafted", "held"].includes(person.status);
  const problem = steps.find((step) => step.send && ["failed", "unknown"].includes(step.send.status))?.send?.status ?? earlier.find((send) => ["failed", "unknown"].includes(send.status))?.status;
  return (
    <>
      {live && <AutoRefresh seconds={6} />}
      <PageHeader
        eyebrow={<Link href={`/leads/sequences/${person.sequenceId}`}>{person.sequenceName}</Link>} title={person.name ?? person.email} description={<><EnrollmentBadge person={person} />{" "}{person.email}</>}
        actions={<>{person.leadId && <Link href={`/leads/${person.leadId}`}>The lead</Link>}<Link href={`/people/${person.contactId}`}>The person</Link>{live && <StopButton id={person.id} name={person.name ?? person.email} />}</>}
      />
      <Stack gap={5}>
        <RightsNotice need="send">You can take this person out, but not decide how the sequence goes on.</RightsNotice>
        <EnrollmentActions person={person} sends={problem} />
        {person.status === "active" && <Alert tone="info" title={person.sequenceStatus === "paused" ? "The sequence is paused" : `Next: step ${person.position}, ${dayTime(person.runAt, tz)} at the earliest`}>{person.sequenceStatus === "paused" ? "They wait here until you switch it on." : "Any answer before then ends it."}</Alert>}
        {person.status === "stopped" && <Alert tone="info" title={`Left ${dayTime(person.endedAt, tz)}`}>{person.reason}</Alert>}
        {steps.map((step) => {
          const done = step.send !== null;
          const current = live && step.number === person.position;
          return (
            <Card key={step.id} title={`Step ${step.number}`} description={step.waitHours === 0 ? "At once" : `After ${describeWait(step.waitHours)}`} actions={done ? <SendBadge send={step.send!} /> : current ? <Badge tone="info">Next</Badge> : <Badge>{live ? "Later" : "Never came"}</Badge>}>
              <Collapsible title={step.subject} defaultOpen={current} meta={step.send ? dayTime(step.send.finishedAt ?? step.send.createdAt, tz) : "As it would be now"}>
                <div style={text}>{step.body}</div>
              </Collapsible>
              {step.send?.status === "drafted" && step.send.modeReason && <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>Why a draft: {step.send.modeReason}.</p>}
              {step.send?.error && <p style={{ margin: "var(--s-2) 0 0", overflowWrap: "anywhere" }}>{step.send.error}</p>}
              {step.send?.threadId && ["sent", "sent_by_user"].includes(step.send.status) && <p style={{ margin: "var(--s-2) 0 0" }}><Link href={`/mail/thread/${encodeURIComponent(step.send.threadId)}`}>Open the conversation</Link></p>}
            </Card>
          );
        })}
        {earlier.length > 0 && (
          <Card title="Not sent" description="Attempts that were given up, and why.">
            <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>{earlier.map((send) => <li key={send.id}><Row gap={2}><SendBadge send={send} /><span>Step {send.stepNumber}, {dayTime(send.createdAt, tz)}</span></Row>{send.error && <div className="ui-muted">{send.error}</div>}</li>)}</Stack>
          </Card>
        )}
        <Card title="What happened"><Timeline>{events.map((event) => <TimelineItem key={event.id} title={event.text} time={dayTime(event.at, tz)}>{event.by}</TimelineItem>)}</Timeline></Card>
      </Stack>
    </>
  );
}
