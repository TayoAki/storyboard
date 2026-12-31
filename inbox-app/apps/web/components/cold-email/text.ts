import type { ColdCheck, ColdMode } from "@app/db";
import { STATUS_TEXT } from "@/lib/labels";
import { sure } from "@/components/categories/text";

export const MODES: { value: ColdMode; label: string; hint: string }[] = [
  { value: "label", label: "Only label", hint: "Cold emails stay in your inbox with the label “Cold email”." },
  { value: "archive", label: "Label and archive", hint: "They leave your inbox. Nothing is deleted, and each one can be undone." },
  { value: "ask", label: "Ask me each time", hint: "Each one waits in the review queue. Nothing happens until you approve." },
];

export const KIND: Record<string, string> = {
  sales: "Selling something", recruiting: "Recruiting", links: "Wants a link or a review", partnership: "Partnership offer", investment: "Investment offer", event: "Event invitation", other: "Other outreach",
};

export function decidedBy(check: Pick<ColdCheck, "decidedBy" | "confidence">): string {
  switch (check.decidedBy) {
    case "fixed": return "A fact, no AI asked";
    case "earlier": return "Same answer as for an earlier email";
    case "user": return "You marked this sender as cold";
    default: return `AI, ${sure(check.confidence)}`;
  }
}

/** What happened to a cold email, in one line. */
export function outcome(check: Pick<ColdCheck, "verdict" | "acted" | "actions">): string {
  if (check.verdict === "not_cold") return "Left alone";
  if (!check.acted) return "Handled by a rule above the filter";
  const states = [...new Set(check.actions.map((action) => STATUS_TEXT[action.status] ?? action.status))];
  return states.join(", ") || "Nothing to do";
}
