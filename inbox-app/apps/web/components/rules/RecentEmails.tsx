import type { RuleDecision } from "@app/db";
import Link from "next/link";
import { Badge, Card, DateTime, EmptyState, SimpleTable, type Tone } from "@/components/ui";
import { describeAction, SOURCE_TEXT, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";

const tone = (status: string): Tone => (STATUS_TONE[status] || "neutral") as Tone;

/** The latest emails a rule handled: who, what, how it was matched and what was done. */
export function RecentEmails({ decisions }: { decisions: RuleDecision[] }) {
  return (
    <Card flush title="Recent emails this rule handled" description="Newest first. Up to 25 are shown. Approve, reject or undo from the review queue and the activity list.">
      <SimpleTable
        caption="Recent emails this rule handled"
        columns={[{ header: "Email" }, { header: "Matched by" }, { header: "What was done" }, { header: "Result" }, { header: "When" }]}
        empty={<EmptyState compact icon="mail" title="No emails yet" description="Emails this rule handles will be listed here." />}
        rows={decisions.map((decision) => ({
          key: decision.id,
          cells: [
            <div key="email" style={{ minWidth: 180 }}>
              <strong>{decision.subject || "(no subject)"}</strong>
              <div className="ui-muted">{decision.fromEmail}</div>
              <Link href={`/rules/explain/${encodeURIComponent(decision.messageId)}`}>Why this rule?</Link>
            </div>,
            <div key="source" style={{ minWidth: 140 }}>
              {SOURCE_TEXT[decision.source ?? ""] ?? "—"}
              {decision.source === "model" && decision.confidence !== null && ` (${Math.round(decision.confidence * 100)}% sure)`}
              {decision.source !== "static" && <div className="ui-muted">{decision.reason}</div>}
            </div>,
            <ul key="actions" style={{ margin: 0, paddingLeft: "var(--s-4)", minWidth: 160 }}>
              {decision.actions.map((action, index) => (
                <li key={index}>
                  {describeAction(action.type, { label: action.label ?? "", to: action.to ?? "" })}
                  {action.status !== "applied" && <span className="ui-muted"> · {STATUS_TEXT[action.status] ?? action.status}</span>}
                </li>
              ))}
            </ul>,
            <Badge key="status" tone={tone(decision.status)}>{STATUS_TEXT[decision.status] ?? decision.status}</Badge>,
            <span key="when" style={{ whiteSpace: "nowrap" }}><DateTime value={decision.createdAt} /></span>,
          ],
        }))}
      />
    </Card>
  );
}
