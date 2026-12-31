"use client";

import { useEffect, useRef } from "react";
import { useHotkeys } from "@/components/ui";

export type MailKeyHandlers = {
  move: (by: 1 | -1) => void;
  open: () => void;
  archive: () => void;
  star: () => void;
  read: () => void;
  unread: () => void;
  label: () => void;
  select: () => void;
  search: () => void;
  reply: () => void;
  replyAll: () => void;
  forward: () => void;
  compose: () => void;
  help: () => void;
  back: () => void;
};

/**
 * The mail screen's shortcuts. They never fire while the user types in a text
 * box or while a dialog is open (useHotkeys sees to both). Enter is handled
 * apart: it must keep working on a focused button or link, so it opens the
 * highlighted conversation only when nothing, or the list itself, has focus.
 */
export function useMailKeys(handlers: MailKeyHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  const on = (name: keyof Omit<MailKeyHandlers, "move">) => () => latest.current[name]();
  useHotkeys({
    j: () => latest.current.move(1),
    k: () => latest.current.move(-1),
    o: on("open"),
    e: on("archive"),
    s: on("star"),
    "shift+i": on("read"),
    "shift+u": on("unread"),
    l: on("label"),
    x: on("select"),
    "/": on("search"),
    r: on("reply"),
    a: on("replyAll"),
    f: on("forward"),
    c: on("compose"),
    "?": on("help"),
    Escape: on("back"),
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target && target !== document.body && target !== document.documentElement) return;
      if (document.querySelector('.ui-overlay:not([data-state="closing"])')) return;
      event.preventDefault();
      latest.current.open();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
