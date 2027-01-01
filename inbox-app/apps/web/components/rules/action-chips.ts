import type { IconName } from "@/components/ui/Icon";
import { fieldFor, valueOf, type ActionLike } from "./actions";

const ICONS: Record<string, IconName> = {
  label: "tag", mark_read: "mail", star: "star", archive: "archive", move_folder: "inbox", mark_spam: "shield", draft_reply: "edit", attach_files: "download", reply: "reply", forward: "arrow-right",
  notify: "bell", set_category: "users", create_task: "check-circle", add_to_digest: "list", call_tool: "link",
};
export const actionIcon = (type: string): IconName => ICONS[type] ?? "zap";

const SHORT: Record<string, string> = { mark_read: "Mark read", star: "Star", archive: "Archive", mark_spam: "Spam", draft_reply: "Draft a reply", attach_files: "Attach files", reply: "Send a reply", notify: "Notify me", set_category: "Set the category", create_task: "Make a task", add_to_digest: "Add to digest", call_tool: "Use a tool" };
/** An action in a word or two, for a chip: "Label: Receipts", "Archive". */
export function actionChip(action: ActionLike): string {
  const value = valueOf(action).trim();
  if (action.type === "label") return value.includes("{{") ? "Label, chosen by the AI" : `Label: ${value}`;
  if (action.type === "forward") return value ? `Forward to ${value}` : "Forward";
  if (action.type === "move_folder") return `Move to ${value}`;
  return SHORT[action.type] ?? fieldFor(action.type).label;
}
