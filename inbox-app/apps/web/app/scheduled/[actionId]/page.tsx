import { getDb, getScheduledAction } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/activity/shared";
import { eventText } from "@/components/activity/story";
import { ApiButton, AutoRefresh } from "@/components/Buttons";
import { ScheduledControls } from "@/components/scheduled/ScheduledControls";
import { actionName, describeCancelIf, describeDelay, outcomeOf, recipientOf } from "@/components/scheduled/text";
import { Alert, Card, CodeBlock, DateTime, DescriptionList, LinkButton, PageHeader, RelativeTime, Stack, Timeline, TimelineItem, type IconName } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ScheduledActionPage({ params }: { params: Promise<{ actionId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const found = await getScheduledAction(getDb(), account.id, (await params).actionId);
  if (!found) notFound();
  const { action, events } = found;
  const name = actionName(action);
  const waiting = action.status === "scheduled";
  const unless = describeCancelIf(action.cancelIf);
  const to = recipientOf(action);

  return (
    <>
      <AutoRefresh seconds={4} />
      <PageHeader eyebrow="Scheduled" title={name} description={waiting ? "Waiting for its time." : "This delayed action is no longer waiting."} actions={<><StatusBadge status={action.status} /><LinkButton href="/scheduled" icon="arrow-left" size="sm">All scheduled</LinkButton></>} />
      <Stack gap={5}>
        <Card title={waiting ? "What will happen" : "What happened"} actions={waiting ? <ScheduledControls action={action} /> : action.undoable ? <ApiButton url={`/api/actions/${action.id}/undo`}>Undo</ApiButton> : undefined}>
          <DescriptionList
            items={[
              { term: "Email", detail: <><Link href={`/activity/${action.decisionId}`}>“{action.subject || "(no subject)"}”</Link> from {action.fromEmail}</> },
              { term: "Rule", detail: action.ruleId ? <Link href={`/rules/${action.ruleId}`}>{action.ruleName}</Link> : action.ruleName ? `${action.ruleName} (deleted)` : "Not on record" },
              { term: waiting ? "Runs" : "Was due", detail: <><DateTime value={action.runAt} /> (<RelativeTime value={action.runAt} />)</> },
              { term: "Delay in the rule", detail: `${describeDelay(action.delayMinutes)} after ${action.asked ? "you approved it" : "the email arrived"}` },
              { term: "Cancelled if", detail: unless ? `${unless[0]!.toUpperCase()}${unless.slice(1)} before then. This is checked in your mailbox just before it runs.` : "Only you can cancel it." },
              ...(to ? [{ term: "Sends to", detail: to }] : []),
              ...(outcomeOf(action) ? [{ term: "Why it did not run", detail: outcomeOf(action) }] : []),
              ...(action.endedAt ? [{ term: action.status === "cancelled" ? "Cancelled" : "Ran", detail: <DateTime value={action.endedAt} /> }] : []),
            ]}
          />
        </Card>
        {(action.status === "failed" || action.status === "unknown") && <Alert tone="bad" title="This needs you" actions={<LinkButton size="sm" href="/failures">Open Failures</LinkButton>}>It came due but did not finish.</Alert>}
        {action.params.body && (
          <Card title={action.tier >= 2 ? "The text it sends" : "The text of the draft"}>
            <CodeBlock>{action.params.body}</CodeBlock>
          </Card>
        )}
        <Card title="Changes" description="What was done to this action, oldest first.">
          <Timeline>
            <TimelineItem title={`Asked for by ${action.ruleName ? `the rule “${action.ruleName}”` : "a rule"}`} icon="filter" time={<DateTime value={action.receivedAt} />} />
            {events.map((event) => {
              const text = eventText(event, name);
              return <TimelineItem key={event.id} title={text.title} tone={text.tone} icon={text.icon as IconName} time={<DateTime value={event.created_at} />}>{text.times && <>From <DateTime value={text.times.from} />{text.times.to && <> to <DateTime value={text.times.to} /></>}.</>}</TimelineItem>;
            })}
            {action.endedAt && (action.status !== "cancelled" || !events.some((event) => event.kind === "schedule_cancelled")) && (
              <TimelineItem title={action.status === "cancelled" ? action.reason : action.status === "applied" || action.status === "undone" ? "Done" : "Did not finish"} tone={action.status === "applied" ? "good" : action.status === "failed" || action.status === "unknown" ? "bad" : "neutral"} icon={action.status === "applied" ? "check-circle" : "close"} time={<DateTime value={action.endedAt} />}>
                {action.error}
              </TimelineItem>
            )}
          </Timeline>
        </Card>
      </Stack>
    </>
  );
}
