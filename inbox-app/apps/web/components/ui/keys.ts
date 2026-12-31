/** Pure keyboard helpers behind useHotkeys and ShortcutHint. No React, no DOM access, so they can be unit-tested. */

export type KeyTarget = { tagName?: string; type?: string | null; isContentEditable?: boolean; readOnly?: boolean } | null | undefined;

// Input types that take no text: a shortcut letter typed while one has focus is not "typing".
const NON_TEXT_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);

/** True when a key press on this element is the user entering text, so page shortcuts must stay out of the way. */
export function isTypingTarget(target: KeyTarget): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  return !NON_TEXT_INPUTS.has((target.type ?? "text").toLowerCase());
}

export type KeyPress = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean };

/**
 * Whether a key press matches a combo written like "j", "?", "Escape",
 * "mod+k" (Cmd or Ctrl), "shift+a" or "alt+n".
 */
export function matchesCombo(event: KeyPress, combo: string): boolean {
  const parts = combo.toLowerCase().split("+");
  // "mod++" or a bare "+" means the plus key itself.
  const key = combo.endsWith("+") ? "+" : (parts.pop() ?? "");
  const mod = parts.includes("mod");
  const shift = parts.includes("shift");
  const alt = parts.includes("alt");
  if (event.key.toLowerCase() !== key) return false;
  if (mod !== !!(event.metaKey || event.ctrlKey)) return false;
  if (alt !== !!event.altKey) return false;
  // Shifted symbols such as "?" arrive with shiftKey set, so only letters, digits and named keys check shift.
  if ((key.length > 1 || /[a-z0-9]/.test(key)) && shift !== !!event.shiftKey) return false;
  return true;
}

const NAMES: Record<string, string> = { escape: "Esc", esc: "Esc", enter: "Enter", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", backspace: "Backspace", delete: "Del", tab: "Tab", " ": "Space", space: "Space", pagedown: "Page Down", pageup: "Page Up" };

/** The key caps to draw for a combo: comboKeys("mod+shift+k", true) → ["⌘", "Shift", "K"]. */
export function comboKeys(combo: string, mac: boolean): string[] {
  const parts = combo === "+" ? ["+"] : combo.split("+").map((part) => part.trim()).filter(Boolean);
  if (combo.length > 1 && combo.endsWith("+")) parts.push("+");
  return parts.map((part) => {
    const lower = part.toLowerCase();
    if (lower === "mod") return mac ? "⌘" : "Ctrl";
    if (lower === "shift") return mac ? "⇧" : "Shift";
    if (lower === "alt") return mac ? "⌥" : "Alt";
    if (lower === "ctrl") return "Ctrl";
    return NAMES[lower] ?? (part.length === 1 ? part.toUpperCase() : part[0]!.toUpperCase() + part.slice(1));
  });
}
