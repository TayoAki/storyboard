"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";
import { applyToThread } from "./list-state";
import type { MailAction, ThreadData } from "./types";

/** The open conversation: loads it, reloads it quietly when asked, and shows a change at once before the mailbox confirms it. */
export function useThread(threadId: string | null) {
  const [data, setData] = useState<ThreadData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const wanted = useRef(threadId);
  wanted.current = threadId;

  const load = useCallback(async (id: string, quiet: boolean) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    const result = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(id)}`, { method: "GET" });
    if (wanted.current !== id) return;
    setLoading(false);
    if (result.ok) {
      setData(result.data);
      setError(null);
    } else if (!quiet) setError({ message: result.error, missing: /not found/i.test(result.error) });
  }, []);

  useEffect(() => {
    setData(null);
    setError(null);
    if (threadId) void load(threadId, false);
    else setLoading(false);
  }, [threadId, load]);

  const reload = useCallback((quiet = true) => {
    if (wanted.current) void load(wanted.current, quiet);
  }, [load]);
  const patch = useCallback((action: MailAction) => setData((current) => (current ? applyToThread(current, action) : current)), []);

  return { data: data && data.thread.threadId === threadId ? data : null, loading, error, reload, patch };
}
