import type { CategoryHistoryEntry, RunItemStatus, RunStatus } from "@app/db";
import type { Tone } from "@/components/ui";

/** The words the category screens use. Plain functions: usable on the server and in the browser. */

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const percent = (part: number, whole: number) => (whole === 0 ? "–" : part > 0 && part / whole < 0.01 ? "under 1%" : `${Math.round((part / whole) * 100)}%`);
export const sure = (confidence: number | null) => (confidence === null ? "" : `${Math.round(confidence * 100)}% sure`);

/** Who put a sender in its category. */
export function setBy(source: string, ruleName: string | null, confidence: number | null): string {
  if (source === "user") return "You";
  if (source === "rule") return ruleName ? `Rule “${ruleName}”` : "A rule (deleted since)";
  return confidence === null ? "AI" : `AI, ${sure(confidence)}`;
}

export const RUN_STATUS: Record<RunStatus, { text: string; tone: Tone }> = {
  queued: { text: "Waiting to start", tone: "neutral" },
  running: { text: "Sorting", tone: "info" },
  done: { text: "Finished", tone: "good" },
  cancelled: { text: "Cancelled", tone: "neutral" },
  budget: { text: "Stopped at your AI budget", tone: "warn" },
  failed: { text: "Failed", tone: "bad" },
};
export const isLive = (status: string) => status === "queued" || status === "running";
export const RUN_SCOPE = { uncategorised: "Senders without a category", selected: "Senders you chose", new: "New senders, sorted by themselves" } as const;

export const ITEM_STATUS: Record<RunItemStatus, { text: string; tone: Tone }> = {
  pending: { text: "Not looked at", tone: "neutral" },
  assigned: { text: "Sorted", tone: "good" },
  suggested: { text: "Suggested", tone: "info" },
  none: { text: "No clear category", tone: "neutral" },
  kept: { text: "Left as it was", tone: "neutral" },
  failed: { text: "Failed", tone: "bad" },
};

/** One line of the change history, without who did it. */
export function describeChange(entry: Pick<CategoryHistoryEntry, "kind" | "senderEmail" | "before" | "after" | "affected">): string {
  const who = entry.senderEmail ?? "A sender";
  switch (entry.kind) {
    case "set": return entry.before && entry.before !== entry.after ? `${who} moved from “${entry.before}” to “${entry.after}”` : `${who} put in “${entry.after}”`;
    case "cleared": return entry.before ? `${who} taken out of “${entry.before}”` : `${who} set to “no category”`;
    case "released": return `${who} left to rules and AI again${entry.before ? `, was in “${entry.before}”` : ""}`;
    case "undone": return `${who} taken out of “${entry.before}”${entry.after ? ` and back to “${entry.after}”` : ""} (undone)`;
    case "created": return `Category “${entry.after}” added`;
    case "edited": return `Category “${entry.after}” edited`;
    case "renamed": return `“${entry.before}” renamed to “${entry.after}”${entry.affected ? `, with ${plural(entry.affected, "rule")} updated` : ""}`;
    case "merged": return `“${entry.before}” merged into “${entry.after}” (${plural(entry.affected ?? 0, "sender")})`;
    case "deleted": return `Category “${entry.before}” deleted (${plural(entry.affected ?? 0, "sender")} left without one)`;
    default: return entry.kind;
  }
}
