import { may } from "@app/core";
import { getDb, listUnpreparedCalls, listWaitingCalls } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { CallRequest } from "@/components/tools/CallRequest";
import { DecideCall, PrepareButton } from "@/components/tools/DecideCall";
import { CallBadge, SampleBadge, senderText, subjectText } from "@/components/tools/status";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Card, DateTime, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Waiting tool calls · Inbox app" };

export default async function ToolApprovalsPage() {
  const member = await currentMember();
  if (!member) return null;
  const { account, actor } = member;
  const [calls, missed] = await Promise.all([listWaitingCalls(getDb(), account.id), listUnpreparedCalls(getDb(), account.id)]);
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Waiting for you" description="Each of these would send something to another service. What you read here is exactly what goes out, and nothing goes out until you say so." />
      <ToolsNav waiting={calls.length + missed.length} />
      <RoleNote need="send" />
      {calls.length + missed.length === 0 ? (
        <EmptyState icon="check-circle" title="Nothing is waiting" description="When a rule wants to use a connected tool, or you try one by hand, it stops here first." action={<LinkButton href="/tools/calls">Past calls</LinkButton>} />
      ) : (
        <Stack gap={4}>
          {missed.map((entry) => (
            <Card key={entry.actionId} tone="warn">
              <Row align="start" gap={3}>
                <Grow style={{ flexBasis: 260 }}><strong>Not worked out yet</strong><div className="ui-muted">For <Link href={`/activity/${entry.decisionId}`}>{subjectText(entry.subject)}</Link> from {senderText(entry.from)}{entry.ruleName && ` · rule “${entry.ruleName}”`}. It can be rejected in the <Link href="/review">review queue</Link>.</div></Grow>
                <PrepareButton actionId={entry.actionId} />
              </Row>
            </Card>
          ))}
          {calls.map((call) => (
            <Card key={call.id} as="article" tone={call.status === "blocked" ? "bad" : "warn"}>
              <Stack gap={4}>
                <Row align="start" gap={3}>
                  <Grow style={{ flexBasis: 260 }}>
                    <strong><Link href={`/tools/calls/${call.id}`}>{call.toolName} on {call.connectionName}</Link></strong>
                    <div className="ui-muted">
                      {call.email ? <>For <Link href={`/activity/${call.decisionId}`}>{subjectText(call.email.subject)}</Link> from {senderText(call.email.from)}{call.email.ruleName && ` · rule “${call.email.ruleName}”`}</> : "You are trying it by hand"} · <DateTime value={call.createdAt} />
                    </div>
                  </Grow>
                  <SampleBadge sample={call.sample} /><CallBadge status={call.status} />
                </Row>
                {call.problem && <Alert tone="bad" title="This cannot be sent">{call.problem}</Alert>}
                <CallRequest call={call} />
                <DecideCall call={call} mayApprove={may(actor, "send")} />
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
