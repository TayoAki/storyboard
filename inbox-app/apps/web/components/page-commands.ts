"use client";

import { useEffect, useRef } from "react";

/** What a screen adds to the command palette while it is open, and its own list of shortcuts for "?". */
export type PageCommands = { title: string; help?: () => void; commands: { id: string; label: string; hint?: string; run: () => void }[] };
export const OPEN_PALETTE = "open-command-palette";

let current: { read: () => PageCommands } | null = null;
/** The actions of the screen that is open. Read when the palette opens. */
export const currentPageCommands = (): PageCommands | null => current?.read() ?? null;

export function usePageCommands(commands: PageCommands): void {
  const latest = useRef(commands);
  latest.current = commands;
  useEffect(() => {
    const mine = { read: () => latest.current };
    current = mine;
    return () => {
      if (current === mine) current = null;
    };
  }, []);
}
