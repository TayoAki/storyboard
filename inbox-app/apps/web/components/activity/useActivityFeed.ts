"use client";

import type { ActivityPage, ActivityRow } from "@app/db";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";

export type Counts = { review: number; failures: number; running: number };
type Live = { fresh: ActivityRow[]; current: ActivityRow[]; counts: Counts };

/** True when the top of the list is on screen, so adding rows above it would not move what the user is reading. */
const nearTop = () => typeof window === "undefined" || window.scrollY < 160;

/**
 * The Activity list's data: the first page from the server, more pages on
 * demand, and a poll that keeps loaded rows current and collects new ones.
 * New rows are inserted directly while the reader is at the top; further down
 * they wait in `waiting` until the reader asks for them, so nothing jumps.
 */
export function useActivityFeed(initial: ActivityPage, query: string, initialCounts: Counts, seconds = 4) {
  const [rows, setRows] = useState(initial.rows);
  const [waiting, setWaiting] = useState<ActivityRow[]>([]);
  const [nextCursor, setNextCursor] = useState(initial.nextCursor);
  const [counts, setCounts] = useState(initialCounts);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The poll reads the latest state without restarting its timer.
  const state = useRef({ rows, waiting });
  state.current = { rows, waiting };
  // Cursor of the newest row the server has told us about. Stays put when the list is empty.
  const newest = useRef<string | null>(initial.rows[0]?.cursor ?? null);
  const polling = useRef(false);

  const poll = useCallback(async () => {
    if (polling.current) return;
    polling.current = true;
    const known = [...state.current.waiting, ...state.current.rows];
    const result = await apiRequest<Live>("/api/activity/live", {
      body: { query, after: newest.current, ids: known.slice(0, 500).map((row) => row.id) },
    });
    polling.current = false;
    if (!result.ok) return; // A missed poll is not worth interrupting the reader; the next one catches up.
    const { fresh, current, counts: nextCounts } = result.data;
    setCounts(nextCounts);

    const byId = new Map(current.map((row) => [row.id, row]));
    const update = (list: ActivityRow[]) => {
      let changed = false;
      const next = list.map((row) => {
        const latest = byId.get(row.id);
        if (!latest || JSON.stringify(latest) === JSON.stringify(row)) return row;
        changed = true;
        return latest;
      });
      return changed ? next : list;
    };
    const have = new Set(known.map((row) => row.id));
    const added = fresh.filter((row) => !have.has(row.id));
    if (fresh[0]) newest.current = fresh[0].cursor;

    if (added.length > 0 && nearTop() && state.current.waiting.length === 0) {
      setRows((list) => [...added, ...update(list)]);
    } else {
      setRows(update);
      if (added.length > 0) setWaiting((list) => [...added, ...update(list)]);
      else setWaiting(update);
    }
  }, [query]);

  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && void poll();
    const timer = setInterval(tick, seconds * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [poll, seconds]);

  const showWaiting = useCallback(() => {
    setRows((list) => [...state.current.waiting, ...list]);
    setWaiting([]);
  }, []);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const result = await apiRequest<ActivityPage>(`/api/activity?${query ? `${query}&` : ""}before=${encodeURIComponent(nextCursor)}`, { method: "GET" });
    setLoadingMore(false);
    if (!result.ok) return setError(result.error);
    setError(null);
    setRows((list) => {
      const have = new Set(list.map((row) => row.id));
      return [...list, ...result.data.rows.filter((row) => !have.has(row.id))];
    });
    setNextCursor(result.data.nextCursor);
  }, [nextCursor, loadingMore, query]);

  return { rows, waiting, counts, hasMore: nextCursor !== null, loadingMore, error, loadMore, showWaiting, refresh: poll };
}
