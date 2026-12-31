// Server-safe pieces shared by Activity, the decision page, the review queue and Failures.
import { Badge, type Tone } from "@/components/ui";
import { describeAction, SOURCE_TEXT, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";

export const toneOf = (status: string): Tone => (STATUS_TONE[status] || "neutral") as Tone;
export const statusText = (status: string) => STATUS_TEXT[status] ?? status;

/** Action types whose text can be edited before approving. Mirrors EDITABLE_TEXT in @app/db. */
export const EDITABLE_FIELDS: Record<string, ("subject" | "body")[]> = {
  send_lead_email: ["subject", "body"],
  reply: ["body"],
  draft_reply: ["body"],
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={toneOf(status)}>{statusText(status)}</Badge>;
}

/** "Rule “Receipts”, matched by a fixed condition" in plain words. */
export function howDecided(d: { rule_name: string | null; source: string | null; confidence: number | null }): string {
  if (!d.rule_name) return "No rule";
  const via = d.source ? (SOURCE_TEXT[d.source] ?? d.source) : null;
  const confidence = d.source === "model" && d.confidence != null ? ` (${Math.round(d.confidence * 100)}% sure)` : "";
  return `Rule “${d.rule_name}”${via ? `, matched by ${via === "AI" ? "the AI" : `a ${via}`}` : ""}${confidence}`;
}

export const actionText = (action: { type: string; params: Record<string, string> }) => describeAction(action.type, action.params ?? {});

/** The same for an email that several rules may have matched. */
export function howMatched(d: Parameters<typeof howDecided>[0] & { matches: { rule_name: string }[] }): string {
  return d.matches.length > 1 ? `${d.matches.length} rules: ${d.matches.map((match) => `“${match.rule_name}”`).join(", ")}` : howDecided(d);
}

/** A short list such as "Label “Receipts”, Archive". */
export const actionList = (actions: { type: string; params: Record<string, string> }[]) => actions.map(actionText).join(", ");

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
