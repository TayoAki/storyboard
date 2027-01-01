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
  attach_files: "Attach files to the draft",
  create_task: "Make a task",
};

/** "{{the client}}" as a reader should see it. */
export const showParts = (text: string | undefined): string => (text ?? "").replace(/\{\{\s*([\s\S]*?)\s*\}\}/g, (_, what: string) => `[AI: ${what || "…"}]`);

export function describeAction(type: string, given: Record<string, string>): string {
  const params = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, showParts(value)]));
  const name = ACTION_LABEL[type] ?? type;
  if (type === "label") return `${name} “${params.label}”`;
  if (type === "move_folder") return `${name} “${params.folder}”`;
  if (type === "set_category") return `${name} “${params.category}”`;
  if (type === "forward" || type === "send_lead_email") return `${name} (${params.to ?? "no address"})`;
  if (type === "draft_reply" && params.files) {
    const count = params.files.split(",").length;
    return `${name} with ${count} ${count === 1 ? "file" : "files"}`;
  }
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

export const SOURCE_TEXT: Record<string, string> = { static: "fixed condition", pattern: "learned pattern", model: "AI", thread: "same conversation" };

/** The end of "matched by …" and "decided by …". */
const HOW_TEXT: Record<string, string> = { static: "a fixed condition", pattern: "a learned pattern", model: "the AI", thread: "the same conversation", user: "you" };
type HowMatched = { source: string | null; confidence?: number | null; origin?: string | null };
/** "the AI, 82% sure", "the same conversation, first chosen by the AI, 82% sure". */
export function matchedBy({ source, confidence, origin }: HowMatched): string {
  const sure = confidence != null && (source === "model" || (source === "thread" && origin !== "static" && origin !== "pattern" && origin !== "user")) ? `, ${Math.round(confidence * 100)}% sure` : "";
  const first = source === "thread" ? `, first chosen by ${HOW_TEXT[origin ?? "model"] ?? "the AI"}` : "";
  return `${HOW_TEXT[source ?? ""] ?? source ?? "nothing"}${first}${sure}`;
}

export function when(date: Date): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
