// Server-safe pieces shared by Activity, the decision page, the review queue and Failures.
import type { FilledField } from "@app/core";
import { Badge, type Tone } from "@/components/ui";
import { describeAction, matchedBy, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";

export const toneOf = (status: string): Tone => (STATUS_TONE[status] || "neutral") as Tone;
export const statusText = (status: string) => STATUS_TEXT[status] ?? status;

/** Action types whose text can be edited before approving. Mirrors EDITABLE_TEXT in @app/db. */
export const EDITABLE_FIELDS: Record<string, ("subject" | "body")[]> = {
  send_lead_email: ["subject", "body"],
  reply: ["body"],
  draft_reply: ["body"],
};

/** The field the AI filled in that a person may change before approving. A draft's guidance is not one: the draft itself is. */
export const editableFill = (item: { filled?: FilledField[] | null }) => item.filled?.find((field) => field.kind !== "guidance" && field.result !== null);
export const isEditable = (item: { type: string; filled?: FilledField[] | null }) => (EDITABLE_FIELDS[item.type] ?? []).length > 0 || Boolean(editableFill(item));

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={toneOf(status)}>{statusText(status)}</Badge>;
}

/** "Rule “Receipts”, matched by a fixed condition" in plain words. */
export function howDecided(d: { rule_name: string | null; source: string | null; confidence: number | null; origin?: string | null }): string {
  if (!d.rule_name) return "No rule";
  return `Rule “${d.rule_name}”${d.source ? `, ${d.source === "user" ? "chosen" : "matched"} by ${matchedBy(d)}` : ""}`;
}

export const actionText = (action: { type: string; params: Record<string, string> }) => describeAction(action.type, action.params ?? {});

/** The same for an email that several rules may have matched. */
export function howMatched(d: Parameters<typeof howDecided>[0] & { matches: { rule_name: string }[] }): string {
  return d.matches.length > 1 ? `${d.matches.length} rules: ${d.matches.map((match) => `“${match.rule_name}”`).join(", ")}` : howDecided(d);
}

/** A short list such as "Label “Receipts”, Archive". */
export const actionList = (actions: { type: string; params: Record<string, string> }[]) => actions.map(actionText).join(", ");

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
