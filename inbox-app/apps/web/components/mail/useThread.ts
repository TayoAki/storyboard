"use client";

import { onlyLooking } from "@/components/team/role";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";
import { applyToThread, threadState } from "./list-state";
import type { MailAction, ThreadData } from "./types";

const POLL_MS = 15_000;

/**
 * The open conversation: loads it, reloads it quietly when asked, and shows a
 * change at once before the mailbox confirms it. `initial` is what the server
 * already read. With `poll`, it also looks for new mail every few seconds
 * (the mail list does that itself for a conversation it is showing).
 */
export function useThread(threadId: string | null, options: { initial?: ThreadData | null; poll?: boolean; /** What is in the trash of it. */ trashed?: boolean } = {}) {
  const [data, setData] = useState<ThreadData | null>(options.initial ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const wanted = useRef(threadId);
  wanted.current = threadId;
  const address = options.trashed ? "?trash=1" : "";

  const load = useCallback(async (id: string, quiet: boolean) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    const result = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(id)}${address}`, { method: "GET" });
    if (wanted.current !== id) return;
    setLoading(false);
    if (result.ok) {
      setData(result.data);
      setError(null);
    } else if (!quiet) setError({ message: result.error, missing: /not found/i.test(result.error) });
  }, [address]);

  const given = useRef(options.initial?.thread.threadId ?? null);
  useEffect(() => {
    // The first load is skipped when the server sent this very conversation.
    const have = given.current !== null && given.current === threadId;
    given.current = null;
    if (have) return;
    setData(null);
    setError(null);
    if (threadId) void load(threadId, false);
    else setLoading(false);
  }, [threadId, load]);

  const reload = useCallback((quiet = true) => {
    if (wanted.current) void load(wanted.current, quiet);
  }, [load]);
  const patch = useCallback((action: MailAction) => setData((current) => (current ? applyToThread(current, action) : current)), []);

  const poll = !!options.poll && threadId !== null;
  useEffect(() => {
    if (!poll) return;
    const tick = () => {
      if (!document.hidden) reload();
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [poll, reload]);

  return { data: data && data.thread.threadId === threadId ? data : null, loading, error, reload, patch };
}

/** Opening a conversation marks it read: once each time it is opened, and again only when a new message arrives while it is open. */
export function useAutoRead(threadId: string | null, data: ThreadData | null, markRead: () => void) {
  const seen = useRef<{ id: string | null; last: string | null }>({ id: null, last: null });
  const latest = useRef(markRead);
  latest.current = markRead;
  useEffect(() => {
    if (seen.current.id !== threadId) seen.current = { id: threadId, last: null };
    if (!data) return;
    const { messages } = data.thread;
    const last = messages[messages.length - 1]?.id ?? "";
    if (seen.current.last === last) return;
    seen.current.last = last;
    if (threadState(data).unread && !onlyLooking()) latest.current();
  }, [threadId, data]);
}
