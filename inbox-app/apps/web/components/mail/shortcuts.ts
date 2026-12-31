/**
 * The mail screen's shortcuts: what each does, its usual key, and the user's
 * own keys. Pure, and shared by the screen, its help, the settings page and
 * the route that saves them.
 */
export const SHORTCUTS = [
  { id: "next", label: "Next conversation", key: "j", group: "Move around" },
  { id: "previous", label: "Previous conversation", key: "k", group: "Move around" },
  { id: "open", label: "Open the highlighted conversation", key: "o", group: "Move around" },
  { id: "search", label: "Search", key: "/", group: "Move around" },
  { id: "help", label: "Show the shortcuts", key: "?", group: "Move around" },
  { id: "archive", label: "Archive (move back to inbox in Archived)", key: "e", group: "Change conversations" },
  { id: "snooze", label: "Snooze", key: "b", group: "Change conversations" },
  { id: "star", label: "Star or remove the star", key: "s", group: "Change conversations" },
  { id: "read", label: "Mark read", key: "shift+i", group: "Change conversations" },
  { id: "unread", label: "Mark unread", key: "shift+u", group: "Change conversations" },
  { id: "label", label: "Labels", key: "l", group: "Change conversations" },
  { id: "select", label: "Select or unselect", key: "x", group: "Change conversations" },
  { id: "reply", label: "Reply", key: "r", group: "Write" },
  { id: "replyAll", label: "Reply all", key: "a", group: "Write" },
  { id: "forward", label: "Forward", key: "f", group: "Write" },
  { id: "compose", label: "New message", key: "c", group: "Write" },
] as const;
export type ShortcutId = (typeof SHORTCUTS)[number]["id"];
export const SHORTCUT_GROUPS = ["Move around", "Change conversations", "Write"] as const;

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
