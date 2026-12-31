import { may } from "@app/core";
import { getDb, getToolCall } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { CallRequest } from "@/components/tools/CallRequest";
import { DecideCall } from "@/components/tools/DecideCall";
import { CallBadge, SampleBadge, senderText, subjectText, TheirWords, took } from "@/components/tools/status";
import { Alert, Card, DateTime, DescriptionList, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool call · Inbox app" };

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await currentMember();
  const account = member?.account;
  if (!account) return null;
  const call = await getToolCall(getDb(), account.id, (await params).id);
  if (!call) notFound();
  const open = call.status === "waiting" || call.status === "blocked";
  const moving = call.status === "approved" || call.status === "sending";
  const again = call.actionId && (call.status === "failed" || call.status === "unknown" || call.status === "tool_error");
  return (
    <>
      {moving && <AutoRefresh seconds={2} />}
      <PageHeader eyebrow={<Link href={open ? "/tools/approvals" : "/tools/calls"}>{open ? "Waiting for you" : "Calls"}</Link>} title={`${call.toolName} on ${call.connectionName}`} actions={<><SampleBadge sample={call.sample} /><CallBadge status={call.status} /></>} />
      <Stack gap={5}>
        {call.problem && <Alert tone="bad" title="This cannot be sent">{call.problem}</Alert>}
        {call.error && call.status !== "tool_error" && (
          <Alert tone="bad" title={call.status === "unknown" ? "It is not clear whether the tool ran" : "The tool did not run"} actions={again && <LinkButton size="sm" href="/failures">Go to Failures</LinkButton>}>
            {call.error} {call.status === "unknown" && "It is never sent twice on its own. Look in the other service to see whether it arrived."}
          </Alert>
        )}
        {moving && <Alert tone="info" title={call.email?.runAt && call.email.runAt > new Date() ? "Approved, and waiting for its time" : "On its way"}>{call.email?.runAt && call.email.runAt > new Date() ? <>It goes out on <DateTime value={call.email.runAt} />. You can still cancel it under <Link href="/scheduled">Scheduled</Link>.</> : "The answer appears here."}</Alert>}
        <Card title={open ? "What would be sent" : call.attempts > 0 ? "What was sent" : "What it was about"} tone={open ? "warn" : undefined} description={open ? "Exactly this, and nothing else. The key for the server goes along as well, if you gave one." : undefined}>
          <Stack gap={4}><CallRequest call={call} />{open && <DecideCall call={call} mayApprove={may(member!.actor, "send")} />}</Stack>
        </Card>
        {(call.status === "done" || call.status === "tool_error") && (
          <Card title={call.status === "done" ? "What the tool answered" : "The tool reported a problem"} description="The other service’s words. They are shown as they came, and nothing here acts on them.">
            {call.result ? <TheirWords>{call.result}</TheirWords> : <span className="ui-muted">{call.error && call.status === "tool_error" ? call.error : "Nothing."}</span>}
          </Card>
        )}
        <Card title="How it came about">
          <DescriptionList items={[
            { term: "Asked for by", detail: call.email ? <>{call.email.ruleName ? `The rule “${call.email.ruleName}”` : "A rule"}, for <Link href={`/activity/${call.decisionId}`}>{subjectText(call.email.subject)}</Link> from {senderText(call.email.from)}</> : "You, by hand" },
            { term: "Written down", detail: <DateTime value={call.createdAt} /> },
            ...(call.approvedAt ? [{ term: "Approved", detail: <><DateTime value={call.approvedAt} /> by {call.approvedBy}</> }] : []),
            ...(call.finishedAt ? [{ term: "Finished", detail: <DateTime value={call.finishedAt} /> }] : []),
            ...(call.attempts > 0 ? [{ term: "Sent", detail: `${call.attempts === 1 ? "Once" : `${call.attempts} times, each on your word`} · took ${took(call.durationMs)}${call.httpStatus ? ` · status ${call.httpStatus}` : ""}` }] : []),
          ]} />
        </Card>
      </Stack>
    </>
  );
}
