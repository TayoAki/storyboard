"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest, useToast } from "@/components/ui";
import { useMailPrefs } from "./MailPrefs";
import { foldQuiet, isQuietRow } from "./quiet-row";
import type { MailFilters } from "./types";
import type { ThreadList } from "./useThreadList";

/** Pages read in a row when all they hold goes into the one row, before scrolling has to ask again. */
const MORE_PAGES = 20;

/** Newsletters and notices as one row, in the whole inbox only: a search, a tab or a label shows what was asked for. */
export function useQuietRow(list: ThreadList, filters: MailFilters) {
  const prefs = useMailPrefs();
  const toast = useToast();
  const [wanted, setWanted] = useState(prefs.oneRow);
  const [open, setOpen] = useState(false);
  const here = filters.view === "inbox" && !filters.label && !filters.q && !filters.unread && !filters.tab && !filters.category;
  const on = wanted && here;
  const { rows, members } = useMemo(() => (on ? foldQuiet(list.rows, open) : { rows: list.rows, members: [] }), [on, list.rows, open]);
  const conversations = useMemo(() => rows.filter((row) => !isQuietRow(row)), [rows]);

  // A page of nothing but newsletters makes the list no longer: read on, or its end would never come into view again.
  const asked = useRef({ length: -1, pages: 0 });
  const { loadMore, hasMore, loadingMore, error } = list;
  const length = rows.length;
  const onEnd = useCallback(() => {
    asked.current = { length, pages: 0 };
    void loadMore();
  }, [length, loadMore]);
  useEffect(() => {
    if (!on || asked.current.length !== length || !hasMore || loadingMore || error || asked.current.pages >= MORE_PAGES) return;
    asked.current.pages++;
    void loadMore();
  }, [on, length, hasMore, loadingMore, error, loadMore, list.rows.length]);

  const setOn = async (next: boolean) => {
    setWanted(next);
    const saved = await apiRequest("/api/mail/preferences", { method: "PUT", body: { oneRow: next } });
    if (!saved.ok) {
      setWanted(!next);
      toast.error("Not saved", saved.error);
    }
  };
  return { /** With the one row among them. */ rows, /** Without it. */ conversations, members, open, toggle: () => setOpen(!open), here, on: wanted, setOn, onEnd };
}
export type QuietRow = ReturnType<typeof useQuietRow>;
