import type { LearningItem } from "@app/db";

/** Words for the learning screens. Pure. */
type Said = Pick<LearningItem, "kind" | "exclude" | "ruleName" | "categoryName">;

/** What it would mean, as a sentence about the sender. */
export function effect(item: Said): string {
  if (item.kind === "cold") return item.exclude ? "Never treat this sender as cold email" : "Treat this sender as cold email";
  if (item.kind === "category") return `Put this sender in the category “${item.categoryName}”`;
  return item.exclude ? `Never match “${item.ruleName}” for this sender` : `Always match “${item.ruleName}” for this sender`;
}

/** Why: what the user did. */
export function because(item: Said & Pick<LearningItem, "evidence">): string {
  const times = item.evidence === 1 ? "in one conversation" : `in ${item.evidence} conversations`;
  if (item.kind === "category") return `You labelled their email “${item.categoryName}” ${times}.`;
  if (item.exclude) return item.kind === "cold" ? `You took back what the cold-email filter did ${times}.` : `You took back what the rule did ${times}.`;
  return item.kind === "cold" ? `You added the cold-email label yourself ${times}.` : `You added the rule’s label yourself ${times}.`;
}

const OPS: Record<string, string> = { archive: "Archived", unarchive: "Moved back to the inbox", mark_spam: "Marked as spam", unmark_spam: "Taken out of spam" };
export const describeChange = (change: { op: string; label: string | null }) =>
  change.op === "add_label" ? `Label “${change.label}” added` : change.op === "remove_label" ? `Label “${change.label}” taken off` : (OPS[change.op] ?? change.op);

export const STATE: Record<LearningItem["state"], { text: string; tone: "neutral" | "good" | "info" }> = {
  noticed: { text: "Noticed", tone: "neutral" }, suggested: { text: "Suggested", tone: "info" }, learned: { text: "Learned", tone: "good" }, dismissed: { text: "Dismissed", tone: "neutral" }, undone: { text: "Undone", tone: "neutral" },
};
export const HOW: Record<string, string> = { user: "You accepted it", auto: "Learned automatically", elsewhere: "Added on the rule’s own screen" };
