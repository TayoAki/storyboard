export const ACTION_LABEL: Record<string, string> = {
  label: "Label",
  archive: "Archive",
  mark_read: "Mark read",
  star: "Star",
  draft_reply: "Draft a reply",
  reply: "Send a reply",
  forward: "Forward",
  send_lead_email: "Email the lead",
  move_folder: "Move to folder",
  mark_spam: "Mark as spam",
  add_to_digest: "Add to digest",
  set_category: "Set sender category",
  notify: "Notify me",
  call_tool: "Use a connected tool",
};

export function describeAction(type: string, params: Record<string, string>): string {
  const name = ACTION_LABEL[type] ?? type;
  if (type === "label") return `${name} “${params.label}”`;
  if (type === "move_folder") return `${name} “${params.folder}”`;
  if (type === "set_category") return `${name} “${params.category}”`;
  if (type === "forward" || type === "send_lead_email") return `${name} (${params.to})`;
  return name;
}

export const STATUS_TONE: Record<string, string> = {
  applied: "good",
  undone: "",
  pending: "",
  executing: "",
  planned: "",
  awaiting_approval: "warn",
  rejected: "",
  skipped: "",
  no_match: "",
  failed: "bad",
  unknown: "bad",
  scheduled: "",
  cancelled: "",
};

export const STATUS_TEXT: Record<string, string> = {
  applied: "Done",
  undone: "Undone",
  pending: "Queued",
  executing: "Running",
  planned: "In progress",
  awaiting_approval: "Needs approval",
  rejected: "Rejected",
  skipped: "Skipped",
  no_match: "No rule matched",
  failed: "Failed",
  unknown: "Unconfirmed",
  scheduled: "Scheduled",
  cancelled: "Cancelled",
};

export const SOURCE_TEXT: Record<string, string> = { static: "fixed condition", pattern: "learned pattern", model: "AI" };

export function when(date: Date): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
