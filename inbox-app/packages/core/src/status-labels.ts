/** Labels that show a conversation's reply status in the mailbox. */
export type StatusLabelNames = { needsReply: string; waiting: string; done: string };
export const DEFAULT_STATUS_LABELS: StatusLabelNames = { needsReply: "Needs reply", waiting: "Waiting", done: "Done" };

/**
 * The one label a conversation should carry. A conversation the app could not
 * check is listed under "needs my reply" to be safe, and is labelled the same way.
 */
export function statusLabelFor(state: string, names: StatusLabelNames): string {
  if (state === "closed") return names.done;
  return state === "waiting" ? names.waiting : names.needsReply;
}

const RESERVED = new Set(["inbox", "sent", "draft", "drafts", "spam", "trash", "bin", "unread", "starred", "important", "chats", "all mail", "snoozed", "scheduled", "outbox"]);

/** Problems by field, in plain words. Empty when the names can be used. */
export function checkStatusLabels(names: StatusLabelNames): Partial<Record<keyof StatusLabelNames, string>> {
  const problems: Partial<Record<keyof StatusLabelNames, string>> = {};
  const seen = new Set<string>();
  for (const key of ["needsReply", "waiting", "done"] as const) {
    const name = names[key].trim();
    const folded = name.toLowerCase();
    if (!name) problems[key] = "Give the label a name.";
    else if (name.length > 60) problems[key] = "Keep the name under 60 characters.";
    else if (/[\u0000-\u001f\u007f/^]/.test(name)) problems[key] = "Leave out / and ^.";
    else if (RESERVED.has(folded)) problems[key] = `“${name}” is a mailbox folder. Choose another name.`;
    else if (seen.has(folded)) problems[key] = "Use three different names.";
    seen.add(folded);
  }
  return problems;
}
