"use client";

import { Badge, Collapsible, LinkButton, RelativeTime, Row, Stack, type Tone } from "@/components/ui";
import { describeAction, SOURCE_TEXT, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";
import type { Decision, MailMessage } from "./types";

const tone = (status: string): Tone => (STATUS_TONE[status] as Tone) || "neutral";

/** What the app's rules decided about the messages of the open conversation, with a link to each full story. */
export function AppDecisions({ decisions, messages }: { decisions: Decision[]; messages: MailMessage[] }) {
  if (decisions.length === 0) return <p className="ui-muted">The app’s rules have not acted on this conversation.</p>;
  const acted = decisions.filter((decision) => decision.actions.length > 0);
  const urgent = decisions.some((decision) => decision.actions.some((action) => ["awaiting_approval", "failed", "unknown"].includes(action.status)));
  const summary = acted.length === 0 ? "No rule matched" : acted.length === 1 ? `Rule “${acted[0]!.ruleName ?? "deleted rule"}”` : `${acted.length} decisions`;
  return (
    <Collapsible title="What the app did" defaultOpen={urgent} meta={<Badge tone={urgent ? "warn" : acted.length ? "accent" : "neutral"} icon="zap">{summary}</Badge>}>
      <Stack gap={3}>
        {decisions.map((decision) => {
          const message = messages.find((entry) => entry.id === decision.messageId);
          const how = decision.source ? `Matched by ${SOURCE_TEXT[decision.source] ?? decision.source}${decision.source === "model" && decision.confidence !== null ? ` (${Math.round(decision.confidence * 100)}% sure)` : ""}` : null;
          return (
            <div key={decision.id} style={{ borderLeft: "3px solid var(--line)", paddingLeft: "var(--s-3)" }}>
              <Row gap={2} align="center">
                <strong>{decision.ruleName ? `Rule “${decision.ruleName}”` : (STATUS_TEXT[decision.status] ?? "No rule matched")}</strong>
                <Badge tone={tone(decision.status)}>{STATUS_TEXT[decision.status] ?? decision.status}</Badge>
                <span className="ui-muted">
                  {message ? `on the message from ${message.from.name ?? message.from.email}, ` : ""}
                  <RelativeTime value={decision.createdAt} />
                </span>
              </Row>
              <div className="ui-muted" style={{ marginTop: 2 }}>
                {how ? `${how}. ` : ""}
                {decision.reason}
              </div>
              {decision.actions.length > 0 && (
                <ul style={{ listStyle: "none", margin: "var(--s-2) 0 0", padding: 0, display: "grid", gap: 4 }}>
                  {decision.actions.map((action) => (
                    <li key={action.id}>
                      <Row gap={2} align="center">
                        <span>{describeAction(action.type, action.params ?? {})}</span>
                        <Badge tone={tone(action.status)}>{STATUS_TEXT[action.status] ?? action.status}</Badge>
                        {action.error && <span className="ui-muted">{action.error}</span>}
                      </Row>
                    </li>
                  ))}
                </ul>
              )}
              <Row style={{ marginTop: "var(--s-2)" }}>
                <LinkButton size="sm" variant="ghost" href={`/activity/${encodeURIComponent(decision.id)}`} iconEnd="arrow-right">
                  Full story{decision.actions.some((action) => action.status === "applied") ? " and undo" : ""}
                </LinkButton>
              </Row>
            </div>
          );
        })}
      </Stack>
    </Collapsible>
  );
}
