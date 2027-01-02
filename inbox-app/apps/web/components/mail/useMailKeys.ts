"use client";

import { useEffect, useRef } from "react";
import { OPEN_PALETTE, usePageCommands } from "@/components/page-commands";
import { useHotkeys } from "@/components/ui";
import { useMailPrefs } from "./MailPrefs";
import { useMailRights } from "./Rights";
import { resolveKeys, SHORTCUTS, type ShortcutId } from "./shortcuts";

export type MailKeyHandlers = {
  move: (by: 1 | -1) => void;
  open: () => void;
  archive: () => void;
  /** To the trash, or out of it. */
  delete: () => void;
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
  /** These belong to the list, and are left out on a page with one conversation. */
  extend?: (by: 1 | -1) => void;
  selectAll?: () => void;
  layout?: () => void;
  /** To the next or previous inbox tab. */
  tab?: (by: 1 | -1) => void;
  undo?: () => void;
  block?: () => void;
  comment?: () => void;
  translate?: () => void;
  copy?: () => void;
};

const NOT_LISTED = new Set<string>(["search", "next", "previous", "open", "select", "extendDown", "extendUp", "more", "help"]);
const LOOKING = new Set<string>(["open", "search", "help", "layout", "copy", "translate", "more"]);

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
  const keys = resolveKeys(shortcuts);
  const call = (id: ShortcutId) => {
    const now = latest.current;
    if (id === "next" || id === "previous") return now.move(id === "next" ? 1 : -1);
    if (id === "extendDown" || id === "extendUp") return now.extend?.(id === "extendDown" ? 1 : -1);
    if (id === "more") return void window.dispatchEvent(new Event(OPEN_PALETTE));
    now[id]?.();
  };
  // Someone who may only look has the keys that look.
  const mine = SHORTCUTS.filter(({ id }) => act || id === "next" || id === "previous" || LOOKING.has(id));
  // A key somebody chose wins from one that is the usual key of something else.
  const chosen = [...mine].sort((a, b) => Number(keys[a.id] !== a.key) - Number(keys[b.id] !== b.key));
  useHotkeys({ ...Object.fromEntries(chosen.map(({ id }) => [keys[id], () => call(id)])), ...(act && handlers.selectAll ? { "mod+a": () => latest.current.selectAll?.() } : {}) }, { enabled: shortcutsOn });
  // The same actions in the command palette, above the screens, and this screen's own list for "?".
  usePageCommands({
    title: "This email",
    help: () => latest.current.help(),
    commands: mine.filter(({ id }) => !NOT_LISTED.has(id) && handlers[id as keyof MailKeyHandlers]).map(({ id, label }) => ({ id, label, hint: shortcutsOn ? keys[id] : undefined, run: () => call(id) })),
  });
  useHotkeys({ Escape: () => latest.current.back() });
  const on = useRef(shortcutsOn);
  on.current = shortcutsOn;
  useEffect(() => {
    // Tab and the arrows belong to the page itself once something on it has the focus.
    const onMove = (event: KeyboardEvent) => {
      const by = event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey) ? 1 : event.key === "ArrowUp" || event.key === "Tab" ? -1 : 0;
      if (!by || !on.current || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && target !== document.body && !target.closest(".mail-list")) return;
      if (document.querySelector('.ui-overlay:not([data-state="closing"])')) return;
      const now = latest.current;
      if (event.key !== "Tab") {
        // An open email scrolls with the arrows.
        if (!now.extend || document.querySelector(".mail-stage-reader")) return;
        now.move(by);
      } else if (now.tab) now.tab(by);
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onMove);
    return () => document.removeEventListener("keydown", onMove);
  }, []);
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
