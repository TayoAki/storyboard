import type { CheckField, ConditionCheck } from "@app/core";
import type { EmailExplanation, StoredMatch } from "@app/db";
import Link from "next/link";
import { Badge, Card, Icon, Row, Stack, type Tone } from "@/components/ui";
import { SOURCE_TEXT } from "@/lib/labels";
import { splitList } from "@/lib/rule-schema";
import { ManagedBadge } from "./ManagedNotice";
import { or } from "./summary";

type Step = EmailExplanation["steps"][number];

const FIELD: Record<CheckField, string> = {
  from: "From", sender: "From a trusted sender", to: "Sent to", cc: "Copied to", subject: "Subject contains", body: "Text contains",
  category: "Sender’s category", mailType: "Kind of mail", notFrom: "Not from", notSubject: "Subject does not contain",
};
const KIND: Record<string, string> = { bulk: "mailing list or automatic mail", personal: "not a mailing list or automatic mail" };

function CheckLine({ check }: { check: ConditionCheck }) {
  const wanted = check.field === "mailType" ? KIND[check.wanted] : or(splitList(check.wanted));
  const seen =
    check.ok === null ? ("could not be read")
      : check.field === "body" ? (check.ok ? "found in the text" : "not found in the text")
      : `the email has ${check.field === "mailType" ? KIND[check.found] : check.found}`;
  return (
    <li style={{ display: "flex", gap: "var(--s-2)", alignItems: "baseline" }}>
      <Icon name={check.ok === null ? "help" : check.ok ? "check" : "close"} size={14} label={check.ok === null ? "Not checked" : check.ok ? "Yes" : "No"} />
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><strong>{FIELD[check.field]}</strong> {wanted} <span className="ui-muted">({seen})</span></span>
    </li>
  );
}

const pattern = (step: Step) => (step.pattern!.field === "from" ? `sender ${step.pattern!.value}` : `subject “${step.pattern!.value}”`);

/** What the rule's fixed checks say about the email today. */
function verdict(step: Step, outbound: boolean): { tone: Tone; badge: string; text: string } {
  if (outbound) return { tone: "neutral", badge: "Not looked at", text: "You sent this email yourself, and rules only look at mail you receive." };
  if (step.offBecauseOf) return { tone: "neutral", badge: "Off now", text: `Its set “${step.offBecauseOf}” is off right now.` };
  if (step.outcome === "off") return { tone: "neutral", badge: "Off", text: "The rule is off, so it is skipped." };
  if (step.walk === "stopped") return { tone: "neutral", badge: "Not reached", text: "A rule above it matches, and the search ends there." };
  switch (step.outcome) {
    case "match":
      return { tone: "good", badge: "Matches", text: step.by === "learned_always" ? `A learned pattern says it always matches this (${pattern(step)}).` : "Its fixed conditions are met. The AI is not needed." };
    case "no":
      return {
        tone: "neutral", badge: "Does not match",
        text: step.by === "exclusion" ? "One of its exceptions applies, and exceptions always win." : step.by === "learned_never" ? `A learned pattern says it never matches this (${pattern(step)}).` : "Its fixed conditions are not met.",
      };
    case "ai":
      if (step.managed?.kind === "cold") return { tone: "info", badge: "Its own check", text: "The cold-email filter looks at who the sender is first, and asks the AI only about strangers. That check is not run again on this page." };
      return step.walk === "skipped_ai"
        ? { tone: "neutral", badge: "AI not asked", text: "Only the AI could decide this rule, and a rule further down matches by fixed conditions, which are used first." }
        : { tone: "info", badge: "The AI decides", text: "Fixed checks cannot settle this rule. The AI is not asked again on this page." };
    default:
      return { tone: "warn", badge: "Cannot tell", text: "It depends on a part of the email that could not be checked here." };
  }
}

/** What happened to this rule when the email was handled, in one sentence. */
function atTheTime(step: Step, stored: StoredMatch | undefined, decision: EmailExplanation["decision"]): string | null {
  if (stored) {
    const sure = stored.source === "model" && stored.confidence !== null ? `, ${Math.round(stored.confidence * 100)}% sure` : "";
    return `It matched when the email came in (${SOURCE_TEXT[stored.source] ?? stored.source}${sure}): ${stored.reason}`;
  }
  if (step.outcome === "ai" && step.walk === "reached") return decision.usedAi ? "It did not match when the email came in. AI was used for this email; if the AI was asked about this rule, it did not pick it." : "It did not match when the email came in, and no AI was used then.";
  if (step.outcome === "match" && step.walk === "reached") return "It did not match when the email came in.";
  return null;
}

/** One rule of the walk: its fixed checks as they are now, and what was stored then. */
export function ExplainStep({ step, index, stored, explanation }: { step: Step; index: number; stored?: StoredMatch; explanation: EmailExplanation }) {
  const now = verdict(step, explanation.outbound);
  const then = explanation.outbound ? null : atTheTime(step, stored, explanation.decision);
  return (
    <Card tone={stored ? "good" : undefined}>
      <Stack gap={2}>
        <Row gap={2}>
          <span className="ui-muted">{index}.</span>
          <Link href={`/rules/${step.rule.id}`}><strong>{step.rule.name}</strong></Link>
          <Badge tone={now.tone}>{now.badge}</Badge>
          {step.managed && <ManagedBadge />}
          {stored && <Badge tone="good" icon="check">Matched then</Badge>}
          {step.rule.continueMatching && <Badge>Also checks below</Badge>}
        </Row>
        <div>{now.text}</div>
        {!explanation.outbound && step.checks.length > 0 && (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {step.checks.map((check) => <CheckLine key={check.field} check={check} />)}
          </ul>
        )}
        {!explanation.outbound && step.rule.kind === "standard" && step.checks.filter((check) => check.field !== "notFrom" && check.field !== "notSubject").length > 1 && (
          <div className="ui-muted">{step.rule.matchMode === "any" ? "One of the conditions is enough." : "All of the conditions must be met."}</div>
        )}
        {step.rule.instructions?.trim() && <div className="ui-muted">For the AI: “{step.rule.instructions.trim()}”</div>}
        {then && <div>{then}</div>}
        {step.changedSince && <div className="ui-muted">This rule was changed after the email was handled. <Link href={`/rules/${step.rule.id}/history`}>See its history</Link></div>}
      </Stack>
    </Card>
  );
}
