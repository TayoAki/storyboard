import { heldBackSentence } from "@app/core";
import { conversationHistory, getDb, type ConversationStep } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FilledNote } from "@/components/activity/FilledNote";
import { matchedHow } from "@/components/activity/MatchedRules";
import { StatusBadge } from "@/components/activity/shared";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Badge, Card, DateTime, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";

/** The address arrives encoded; one that is not valid encoding is simply not a conversation we know. */
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
/** Statuses whose reason is worth reading: something did not simply happen. */
const EXPLAINED = ["awaiting_approval", "skipped", "cancelled", "rejected", "failed", "unknown"];

export default async function ConversationPage({ params }: { params: Promise<{ threadId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const steps = await conversationHistory(getDb(), account.id, decode((await params).threadId));
  if (!steps) notFound();
  const incoming = steps.filter((step) => !step.outbound);
  const asked = incoming.filter((step) => step.matches.some((match) => match.source === "model")).length;
  const kept = incoming.filter((step) => step.matches.some((match) => match.source === "thread")).length;

  return (
    <>
      <AutoRefresh seconds={6} />
      <PageHeader
        eyebrow="Conversation"
        title={steps[0]!.subject || "(no subject)"}
        description="What your rules decided about each message, oldest first, and why. Only messages the app has seen are listed."
        actions={<LinkButton href="/rules/explain" icon="arrow-left">Explain an email</LinkButton>}
      />
      <Stack gap={4}>
        <Row gap={2}>
          <Badge>{incoming.length} received</Badge>
          <Badge>{steps.length - incoming.length} sent</Badge>
          {asked > 0 && <Badge tone="info">A rule chosen by the AI {asked === 1 ? "once" : `${asked} times`}</Badge>}
          {kept > 0 && <Badge tone="good">Kept by the same rule {kept === 1 ? "once" : `${kept} times`}</Badge>}
        </Row>
        {steps.length === 500 && <Alert tone="info">Only the first 500 messages are shown.</Alert>}
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-3)" }}>
          {steps.map((step, index) => <li key={step.decisionId}><Step step={step} index={index + 1} /></li>)}
        </ol>
      </Stack>
    </>
  );
}

function Step({ step, index }: { step: ConversationStep; index: number }) {
  if (step.outbound) {
    return (
      <Card>
        <Row gap={2}>
          <span className="ui-muted">{index}.</span>
          <strong>{step.sentBy === "you" ? "You wrote" : step.sentBy === "a rule" ? "A rule sent an email" : "An automatic reply went out"}</strong>
          <span className="ui-muted"><DateTime value={step.at} /></span>
        </Row>
        <div className="ui-muted">{step.sentBy === "you" ? "From here on, rules that stop once you have written leave this conversation alone." : "This does not count as you joining the conversation."}</div>
      </Card>
    );
  }
  return (
    <Card tone={step.matches.length ? "good" : undefined}>
      <Stack gap={3}>
        <Row gap={2}>
          <span className="ui-muted">{index}.</span>
          <strong style={{ overflowWrap: "anywhere", minWidth: 0 }}>{step.fromEmail}</strong>
          <StatusBadge status={step.status} />
          <span className="ui-muted"><DateTime value={step.at} /></span>
        </Row>
        <div style={{ overflowWrap: "anywhere" }}>{step.subject || "(no subject)"}</div>
        {step.matches.length === 0 && <div className="ui-muted">{step.reason}</div>}
        {step.matches.map((match, at) => (
          <div key={at} style={{ overflowWrap: "anywhere" }}>
            {match.ruleId ? <Link href={`/rules/${match.ruleId}`}><strong>{match.ruleName}</strong></Link> : <strong>{match.ruleName} (deleted)</strong>} <span className="ui-muted">{matchedHow(match)}. {match.reason}</span>
          </div>
        ))}
        {step.matches.length > 0 && step.heldBack.length > 0 && <div className="ui-muted">{heldBackSentence(step.heldBack)}.</div>}
        {step.actions.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
            {step.actions.map((action) => (
              <li key={action.id} style={{ overflowWrap: "anywhere" }}>
                <Row gap={2}><span>{describeAction(action.type, action.params)}</span><StatusBadge status={action.status} /></Row>
                {EXPLAINED.includes(action.status) && <div className="ui-muted">{action.error ?? action.reason}</div>}
                <FilledNote filled={action.filled} />
              </li>
            ))}
          </ul>
        )}
        <Row gap={2}>
          <LinkButton size="sm" variant="ghost" href={`/activity/${encodeURIComponent(step.decisionId)}`}>Full story</LinkButton>
          <LinkButton size="sm" variant="ghost" href={`/rules/explain/${encodeURIComponent(step.messageId)}`}>Why each rule did or did not run</LinkButton>
        </Row>
      </Stack>
    </Card>
  );
}
