"use client";

import { Badge, Collapsible, DateTime, LinkButton, RelativeTime, Row, Stack, type Tone } from "@/components/ui";
import { describeAction, matchedBy, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";
import { WrongChoice } from "@/components/activity/WrongChoice";
import type { Decision, DecisionAction, DecisionMatch, MailMessage } from "./types";

const tone = (status: string): Tone => (STATUS_TONE[status] as Tone) || "neutral";
const URGENT = ["awaiting_approval", "failed", "unknown"];
/** Statuses whose reason is worth reading: something the rule asked for did not simply happen. */
const EXPLAINED = ["awaiting_approval", "skipped", "cancelled", "rejected"];

const how = (match: DecisionMatch) => `Matched by ${matchedBy(match)}`;

function ActionLine({ action, nameRule }: { action: DecisionAction; nameRule: boolean }) {
  const why = action.error ?? (EXPLAINED.includes(action.status) ? action.note : null);
  return (
    <li>
      <Row gap={2} align="center">
        <span style={{ overflowWrap: "anywhere" }}>{describeAction(action.type, action.params ?? {})}</span>
        <Badge tone={tone(action.status)} icon={action.status === "scheduled" ? "clock" : undefined}>{STATUS_TEXT[action.status] ?? action.status}</Badge>
        {action.status === "scheduled" && action.runAt && <span className="ui-muted">for <DateTime value={action.runAt} /></span>}
        {nameRule && action.ruleName && <span className="ui-muted">from “{action.ruleName}”</span>}
      </Row>
      {why && <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{why}</div>}
    </li>
  );
}

/** "Rule “Receipts”", "3 rules", or "No rule matched", for the folded heading. */
function summarize(decisions: Decision[]): string {
  const names = [...new Set(decisions.flatMap((decision) => decision.matches.map((match) => match.ruleName)))];
  return names.length === 0 ? "No rule matched" : names.length === 1 ? `Rule “${names[0]}”` : `${names.length} rules`;
}

/** What the app's rules decided about the messages of the open conversation, with a link to each full story. */
export function AppDecisions({ decisions, messages, canCorrect = false, onCorrected }: { decisions: Decision[]; messages: MailMessage[]; canCorrect?: boolean; onCorrected?: () => void }) {
  if (decisions.length === 0) return <p className="ui-muted" style={{ margin: 0 }}>The app’s rules have not looked at this conversation.</p>;
  const actions = decisions.flatMap((decision) => decision.actions);
  const urgent = actions.some((action) => URGENT.includes(action.status));
  const scheduled = actions.filter((action) => action.status === "scheduled").length;
  const meta = (
    <Row gap={1}>
      <Badge tone={urgent ? "warn" : actions.length ? "accent" : "neutral"} icon="zap">{summarize(decisions)}</Badge>
      {scheduled > 0 && <Badge icon="clock">{scheduled} scheduled</Badge>}
    </Row>
  );
  const latest = decisions.at(-1)!;
  return (
    <div className="mail-did">
    <Collapsible title="What the app did" defaultOpen={urgent || scheduled > 0} meta={meta}>
      <Stack gap={3}>
        {decisions.map((decision) => {
          const message = messages.find((entry) => entry.id === decision.messageId);
          return (
            <div key={decision.id} data-decision={decision.id} style={{ borderLeft: "3px solid var(--line)", paddingLeft: "var(--s-3)" }}>
              <Row gap={2} align="center">
                <span className="ui-muted">
                  {message ? `Message from ${message.from.name ?? message.from.email}, ` : "A message, "}
                  <RelativeTime value={decision.createdAt} />
                </span>
                <Badge tone={tone(decision.status)}>{STATUS_TEXT[decision.status] ?? decision.status}</Badge>
              </Row>
              {decision.matches.length === 0 && <div className="ui-muted" style={{ marginTop: 2 }}>{decision.reason}</div>}
              {decision.matches.map((match, index) => (
                <div key={index} style={{ marginTop: "var(--s-2)" }}>
                  <strong style={{ overflowWrap: "anywhere" }}>Rule “{match.ruleName}”</strong>
                  <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{how(match)}. {match.reason}</div>
                </div>
              ))}
              {decision.actions.length > 0 && (
                <ul style={{ listStyle: "none", margin: "var(--s-2) 0 0", padding: 0, display: "grid", gap: 4 }}>
                  {decision.actions.map((action) => <ActionLine key={action.id} action={action} nameRule={decision.matches.length > 1} />)}
                </ul>
              )}
              <Row gap={1} style={{ marginTop: "var(--s-2)" }}>
                {canCorrect && decision !== latest && <WrongChoice decisionId={decision.id} onDone={onCorrected} />}
                <LinkButton size="sm" variant="ghost" href={`/activity/${encodeURIComponent(decision.id)}`} iconEnd="arrow-right">
                  Full story{decision.actions.some((action) => action.status === "applied") ? " and undo" : ""}
                </LinkButton>
              </Row>
            </div>
          );
        })}
      </Stack>
    </Collapsible>
    {canCorrect && <WrongChoice decisionId={latest.id} onDone={onCorrected} />}
    </div>
  );
}
