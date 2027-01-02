/**
 * The mail screen's shortcuts: what each does, its usual key, and the user's
 * own keys. Pure, and shared by the screen, its help, the settings page and
 * the route that saves them.
 */
export const SHORTCUTS = [
  { id: "next", label: "Next email", key: "j", group: "Move around" },
  { id: "previous", label: "Previous email", key: "k", group: "Move around" },
  { id: "open", label: "Open the highlighted email", key: "o", group: "Move around" },
  { id: "search", label: "Search", key: "/", group: "Move around" },
  { id: "archive", label: "Archive, or move back to the inbox", key: "e", group: "Sort" },
  { id: "delete", label: "Delete, or put back from the trash", key: "#", group: "Sort" },
  { id: "snooze", label: "Snooze", key: "h", group: "Sort" },
  { id: "star", label: "Star or remove the star", key: "s", group: "Sort" },
  { id: "label", label: "Label", key: "l", group: "Sort" },
  { id: "unread", label: "Mark unread", key: "u", group: "Sort" },
  { id: "read", label: "Mark read", key: "shift+i", group: "Sort" },
  { id: "block", label: "Stop mail from this sender", key: "shift+u", group: "Sort" },
  { id: "select", label: "Select or unselect", key: "x", group: "Sort" },
  { id: "extendDown", label: "Select this and the next", key: "shift+j", group: "Sort" },
  { id: "extendUp", label: "Select this and the previous", key: "shift+k", group: "Sort" },
  { id: "undo", label: "Undo the last change", key: "z", group: "Sort" },
  { id: "more", label: "All actions for this email", key: ".", group: "Sort" },
  { id: "layout", label: "List or split view", key: "shift+v", group: "View" },
  { id: "comment", label: "Comment for your team", key: "m", group: "View" },
  { id: "translate", label: "Translate", key: "shift+t", group: "View" },
  { id: "copy", label: "Copy the email", key: "shift+c", group: "View" },
  { id: "help", label: "Show the shortcuts", key: "?", group: "View" },
  { id: "compose", label: "New email", key: "c", group: "Write" },
  { id: "reply", label: "Reply", key: "r", group: "Write" },
  { id: "replyAll", label: "Reply all", key: "a", group: "Write" },
  { id: "forward", label: "Forward", key: "f", group: "Write" },
] as const;
export type ShortcutId = (typeof SHORTCUTS)[number]["id"];
export const SHORTCUT_GROUPS = ["Move around", "Sort", "View", "Write"] as const;
/** Keys that are the same for everybody, for the help. */
export const FIXED_SHORTCUTS: { group: (typeof SHORTCUT_GROUPS)[number]; keys: string | string[]; label: string }[] = [
  { group: "Move around", keys: ["Tab", "shift+Tab"], label: "Next or previous inbox tab" },
  { group: "Move around", keys: "Escape", label: "Back to the list, or clear the selection" },
  { group: "Move around", keys: "g+i", label: "Go to the inbox" },
  { group: "Move around", keys: "g+a", label: "Go to the assistant" },
  { group: "Sort", keys: "mod+a", label: "Select all" },
  { group: "View", keys: "mod+k", label: "Jump to a screen or action" },
  { group: "View", keys: "mod+j", label: "Open the assistant beside your mail" },
  { group: "Write", keys: "mod+enter", label: "Send" },
  { group: "Write", keys: "mod+shift+enter", label: "Send and archive" },
  { group: "Write", keys: "mod+shift+l", label: "Send later" },
];

const known = (id: string): id is ShortcutId => SHORTCUTS.some((entry) => entry.id === id);
/** One character, or Shift with a letter or digit. Other combinations belong to the browser or the system. */
export const isUsableKey = (key: string) => /^[a-z0-9]$/.test(key) || /^shift\+[a-z0-9]$/.test(key) || /^[/?.,;'[\]\\=\-!#]$/.test(key);

/** What pressing a key gives, in the spelling used here. Null for one that cannot be a shortcut. */
export function keyFromPress(event: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): string | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const lower = event.key.toLowerCase();
  const key = event.shiftKey && /^[a-z0-9]$/.test(lower) ? `shift+${lower}` : lower;
  return isUsableKey(key) ? key : null;
}

/** Every shortcut's key: the user's own where they chose one, else the usual one. */
export function resolveKeys(custom: Record<string, string>): Record<ShortcutId, string> {
  return Object.fromEntries(SHORTCUTS.map((entry) => [entry.id, custom[entry.id] && isUsableKey(custom[entry.id]!) ? custom[entry.id]! : entry.key])) as Record<ShortcutId, string>;
}
/** What cannot be saved, by shortcut. */
export function keyProblems(custom: Record<string, string>): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const [id, key] of Object.entries(custom)) {
    if (!known(id)) problems[id] = "There is no such shortcut.";
    else if (!isUsableKey(key)) problems[id] = "Use a letter, a digit or a sign, with or without Shift.";
  }
  const keys = resolveKeys(custom);
  const taken = new Map<string, ShortcutId>();
  for (const { id } of SHORTCUTS) {
    const other = taken.get(keys[id]);
    if (other) problems[custom[id] ? id : other] ??= `“${SHORTCUTS.find((entry) => entry.id === (custom[id] ? other : id))!.label}” uses this key already.`;
    else taken.set(keys[id], id);
  }
  return problems;
}
/** Only what differs from the usual keys: later changes to those then reach the user too. */
export const changedKeys = (custom: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(custom).filter(([id, key]) => SHORTCUTS.some((entry) => entry.id === id && entry.key !== key)));
