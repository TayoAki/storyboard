"use client";

import { useEffect, useRef } from "react";
import { usePageCommands } from "@/components/page-commands";
import { useHotkeys } from "@/components/ui";
import { useMailPrefs } from "./MailPrefs";
import { useMailRights } from "./Rights";
import { resolveKeys, SHORTCUTS } from "./shortcuts";

export type MailKeyHandlers = {
  move: (by: 1 | -1) => void;
  open: () => void;
  archive: () => void;
  star: () => void;
  read: () => void;
  unread: () => void;
  label: () => void;
  snooze: () => void;
  select: () => void;
  search: () => void;
  reply: () => void;
  replyAll: () => void;
  forward: () => void;
  compose: () => void;
  help: () => void;
  back: () => void;
};

const MOVING = new Set<string>(["next", "previous", "open", "select", "help"]);
const LOOKING = new Set<string>(["open", "search", "help"]);

/**
 * The mail screen's shortcuts. They never fire while the user types in a text
 * box or while a dialog is open (useHotkeys sees to both). Enter is handled
 * apart: it must keep working on a focused button or link, so it opens the
 * highlighted conversation only when nothing, the list itself
 * or a tick box has focus.
 */
export function useMailKeys(handlers: MailKeyHandlers) {
  const { shortcuts, shortcutsOn } = useMailPrefs();
  const { act } = useMailRights();
  const latest = useRef(handlers);
  latest.current = handlers;
  // The user's own keys, or the usual ones. Escape and Enter are fixed: they mean the same on every screen.
  const { next, previous, ...rest } = resolveKeys(shortcuts);
  // Someone who may only look has the keys that look.
  const run = Object.fromEntries(Object.entries(rest).filter(([name]) => act || LOOKING.has(name)).map(([name, key]) => [key, () => latest.current[name as Exclude<keyof MailKeyHandlers, "move">]()]));
  useHotkeys({ [next]: () => latest.current.move(1), [previous]: () => latest.current.move(-1), ...run }, { enabled: shortcutsOn });
  // The same actions in the command palette, above the screens, and this screen's own list for "?".
  usePageCommands({
    title: "This conversation",
    help: () => latest.current.help(),
    commands: SHORTCUTS.filter(({ id }) => !MOVING.has(id) && (act || LOOKING.has(id))).map(({ id, label }) => ({ id, label, hint: shortcutsOn ? rest[id as keyof typeof rest] : undefined, run: () => latest.current[id as Exclude<keyof MailKeyHandlers, "move">]() })),
  });
  useHotkeys({ Escape: () => latest.current.back() });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      // A tick box does nothing with Enter itself, and keeps the focus after a click on it.
      const tick = target instanceof HTMLInputElement && target.type === "checkbox";
      if (target && !tick && target !== document.body && target !== document.documentElement) return;
      if (document.querySelector('.ui-overlay:not([data-state="closing"])')) return;
      event.preventDefault();
      latest.current.open();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
