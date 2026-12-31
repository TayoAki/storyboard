"use client";

import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";

/**
 * While `url` is set, fetch it every `everyMs` and hand each result to
 * `onData`, which returns true when there is nothing more to wait for.
 * `slow` turns true after `slowAfterMs`, so the page can say why it is waiting.
 */
export function usePolling<T>(url: string | null, onData: (data: T) => boolean, options: { everyMs?: number; slowAfterMs?: number } = {}) {
  const { everyMs = 700, slowAfterMs = 20_000 } = options;
  const handler = useRef(onData);
  handler.current = onData;
  const [slow, setSlow] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    setSlow(false);
    setLost(false);
    if (!url) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const tick = async () => {
      const result = await apiRequest<T>(url, { method: "GET" });
      if (stopped) return;
      setLost(!result.ok);
      if (result.ok && handler.current(result.data)) return;
      if (Date.now() - started > slowAfterMs) setSlow(true);
      timer = setTimeout(tick, everyMs);
    };
    timer = setTimeout(tick, 250);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url, everyMs, slowAfterMs]);

  return { slow, lost };
}
