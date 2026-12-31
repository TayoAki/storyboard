// Turns the answer of /api/decisions/[id]/undo-all into words. Plain functions, usable anywhere.
import { describeAction } from "@/lib/labels";

type Brief = { id: string; type: string; params: Record<string, string> };
export type UndoAllResponse = { requested: Brief[]; notUndone: (Brief & { reason: string })[]; alreadyUndone: number };

export function undoAllMessage(result: UndoAllResponse): { title: string; description?: string; tone: "good" | "warn" | "neutral" } {
  const left = result.notUndone.map((item) => `${describeAction(item.type, item.params ?? {})}: ${item.reason}`).join(" ");
  const count = result.requested.length;
  if (count === 0) {
    return result.notUndone.length > 0
      ? { title: "Nothing could be undone", description: left, tone: "warn" }
      : { title: "Nothing left to undo", description: "Everything reversible for this email was already undone.", tone: "neutral" };
  }
  const title = `Undoing ${count} ${count === 1 ? "action" : "actions"}`;
  return result.notUndone.length > 0
    ? { title, description: `Left as is: ${left}`, tone: "warn" }
    : { title, description: "They will be reversed in a moment.", tone: "good" };
}
