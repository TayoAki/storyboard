"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, type ApiResult } from "@/components/ui";
import { addRows, applyToRow, leavesGap, mergeFirstPage, withPending, type Pending } from "./list-state";
import { filtersKey, listUrl, type MailAction, type MailFilters, type ThreadPage, type ThreadRow } from "./types";

const POLL_MS = 15_000;
const PAGE = 100;
/** How many pages in a row may come back without a row to show before scrolling has to ask again. */
const MAX_EMPTY_PAGES = 50;

export type InitialList = { key: string; page: ThreadPage | null; error: string | null };

/**
 * The conversations on screen for one set of filters: the first page, more
 * pages as the list is scrolled, and fresh mail folded in every few seconds
 * (and when the tab is shown again) without moving a list the user has
 * scrolled. Changes still on their way to the mailbox are kept applied on top
 * of whatever the server says, so a row does not flick back.
 */
export function useThreadList(filters: MailFilters, initial: InitialList, options: { isScrolled: () => boolean; openThread: string | null; mailbox: string; onOtherMailbox: () => void }) {
  const key = filtersKey(filters);
  const fromServer = initial.key === key ? initial : null;
  const [rows, setRowsState] = useState<ThreadRow[]>(fromServer?.page?.threads ?? []);
  const [incoming, setIncomingState] = useState<ThreadRow[]>([]);
  // The current lists, readable at once after a change (state lags by a render).
  const rowsNow = useRef(rows);
  const incomingNow = useRef(incoming);
  const setRows = useCallback((next: ThreadRow[]) => {
    rowsNow.current = next;
    setRowsState(next);
  }, []);
  const setIncoming = useCallback((next: ThreadRow[]) => {
    incomingNow.current = next;
    setIncomingState(next);
  }, []);
  const [loading, setLoading] = useState(!fromServer);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(fromServer?.error ?? null);
  const [hasMore, setHasMore] = useState(!!fromServer?.page?.nextCursor);
  const cursor = useRef<string | null>(fromServer?.page?.nextCursor ?? null);
  const pending = useRef<Pending>(new Map());
  const generation = useRef(0);
  const latest = useRef({ filters, key, options });
  latest.current = { filters, key, options };
  const busyMore = useRef(false);
  /** So much mail arrived that the first page no longer meets the rows on screen: the list has to start again. */
  const gap = useRef(false);

  const shown = useCallback((list: ThreadRow[]) => list.flatMap((row) => withPending(row, pending.current, latest.current.filters) ?? []), []);

  /** Fetch the first page and fold it in. `replace` starts the list again (new filters, a manual reload). */
  const refresh = useCallback(async (mode: "merge" | "replace" = "merge") => {
    const mine = generation.current;
    const { filters: current, options: now } = latest.current;
    const result = await apiRequest<ThreadPage>(listUrl(current, null, 50), { method: "GET" });
    if (mine !== generation.current) return;
    if (!result.ok) {
      if (mode === "replace") setError(result.error);
      setLoading(false);
      return;
    }
    // Another mailbox was chosen in another tab: never mix its mail into this list.
    if (result.data.mailbox && result.data.mailbox !== now.mailbox) return now.onOtherMailbox();
    setError(null);
    setLoading(false);
    const page = { threads: shown(result.data.threads), nextCursor: result.data.nextCursor };
    if (mode === "replace") {
      gap.current = false;
      cursor.current = page.nextCursor;
      setHasMore(!!page.nextCursor);
      setIncoming([]);
      setRows(page.threads);
      return;
    }
    if (leavesGap(rowsNow.current, page)) {
      if (now.isScrolled()) {
        gap.current = true;
        setIncoming(page.threads);
      } else {
        cursor.current = page.nextCursor;
        setHasMore(true);
        setIncoming([]);
        setRows(page.threads);
      }
      return;
    }
    gap.current = false;
    const merged = mergeFirstPage(rowsNow.current, page, { hold: now.isScrolled(), keep: now.openThread ? new Set([now.openThread]) : undefined });
    setIncoming(merged.incoming);
    setRows(merged.rows);
  }, [shown, setRows, setIncoming]);

  // New filters: start again, unless the server already rendered this exact list.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (fromServer) return;
    }
    generation.current++;
    cursor.current = null;
    busyMore.current = false;
    gap.current = false;
    // Changes still on their way are kept: they hold in whatever list is shown next.
    setLoadingMore(false);
    setRows([]);
    setIncoming([]);
    setHasMore(false);
    setError(null);
    setLoading(true);
    void refresh("replace");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Freshness: every few seconds while the tab is visible, and at once when it becomes visible again.
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void refresh();
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  /** The next page, from the mailbox's own cursor. A filtered page can come back empty, so keep going until rows arrive or the end. */
  const loadMore = useCallback(async () => {
    if (busyMore.current || !cursor.current) return;
    busyMore.current = true;
    setLoadingMore(true);
    setError(null);
    const mine = generation.current;
    for (let round = 0; round < MAX_EMPTY_PAGES && cursor.current; round++) {
      const from: string = cursor.current;
      const result: ApiResult<ThreadPage> = await apiRequest<ThreadPage>(listUrl(latest.current.filters, from, PAGE), { method: "GET" });
      if (mine !== generation.current) return;
      if (!result.ok) {
        setError(result.error);
        break;
      }
      if (result.data.mailbox && result.data.mailbox !== latest.current.options.mailbox) {
        latest.current.options.onOtherMailbox();
        break;
      }
      cursor.current = result.data.nextCursor;
      setHasMore(!!result.data.nextCursor);
      const more = shown(result.data.threads);
      if (more.length > 0) {
        setRows(addRows(rowsNow.current, more));
        break;
      }
    }
    busyMore.current = false;
    setLoadingMore(false);
  }, [shown, setRows]);

  // Nothing to show but the mailbox has more (a filter that skipped a whole page, or every row was just archived): read on.
  const nothingYet = !loading && !loadingMore && !error && hasMore && rows.length === 0;
  useEffect(() => {
    if (nothingYet) void loadMore();
  }, [nothingYet, loadMore]);

  /** Bring the held-back new mail into the list. */
  const showIncoming = useCallback(() => {
    if (gap.current) return void refresh("replace");
    if (incomingNow.current.length > 0) setRows(addRows(rowsNow.current, incomingNow.current));
    setIncoming([]);
  }, [refresh, setRows, setIncoming]);

  /** Apply a change to rows at once and remember it until `settle` says the mailbox has caught up. */
  const applyNow = useCallback((ids: string[], action: MailAction) => {
    for (const id of ids) pending.current.set(id, [...(pending.current.get(id) ?? []), action]);
    const wanted = new Set(ids);
    setRows(rowsNow.current.flatMap((row) => (wanted.has(row.threadId) ? (applyToRow(row, action, latest.current.filters) ?? []) : row)));
    setIncoming(incomingNow.current.filter((row) => !wanted.has(row.threadId)));
  }, [setRows, setIncoming]);

  const settle = useCallback((ids: string[], action: MailAction) => {
    for (const id of ids) {
      const rest = [...(pending.current.get(id) ?? [])];
      const at = rest.indexOf(action);
      if (at !== -1) rest.splice(at, 1);
      if (rest.length > 0) pending.current.set(id, rest);
      else pending.current.delete(id);
    }
  }, []);

  /** Names the list on screen, to pass back to `restore`. */
  const listKey = useCallback(() => latest.current.key, []);
  /** Put rows back as they were (a change failed, or was undone), if the list they came from is still the one shown. */
  const restore = useCallback((snapshot: ThreadRow[], from?: string) => {
    if (from === undefined || from === latest.current.key) setRows(addRows(rowsNow.current, snapshot));
  }, [setRows]);

  return { listKey, rows, incoming, loading, loadingMore, error, hasMore, refresh, loadMore, showIncoming, applyNow, settle, restore };
}

export type ThreadList = ReturnType<typeof useThreadList>;
