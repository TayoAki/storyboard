"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "@/components/ui";
import { inProgress, type RunDetail } from "./types";

const backfilling = (detail: RunDetail) => detail.backfill.requested > detail.backfill.done + detail.backfill.failed;

/**
 * Keeps one run up to date: polls while the dry run or its backfill is still
 * moving, and stops when both are settled. `gone` is set if the run was deleted.
 */
export function useRun(runId: string | null, initial: RunDetail | null = null, everyMs = 1500) {
  const [detail, setDetail] = useState<RunDetail | null>(initial);
  const [gone, setGone] = useState(false);
  const [failures, setFailures] = useState(0);
  const latest = useRef(detail);
  latest.current = detail;

  const refresh = useCallback(async () => {
    if (!runId) return;
    const result = await apiRequest<RunDetail & { error?: string }>(`/api/lab/runs/${runId}`, { method: "GET" });
    if (result.ok) {
      setFailures(0);
      setDetail(result.data);
    } else if (result.error.includes("no longer exists")) setGone(true);
    else setFailures((count) => count + 1);
  }, [runId]);

  useEffect(() => {
    setGone(false);
    setFailures(0);
    if (!runId) return void setDetail(null);
    if (latest.current?.run.id !== runId) setDetail(null);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const current = latest.current;
      if (!current || current.run.id !== runId || inProgress(current.run) || backfilling(current)) await refresh();
      if (!stopped) timer = setTimeout(tick, everyMs);
    };
    timer = setTimeout(tick, latest.current?.run.id === runId ? everyMs : 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runId, everyMs, refresh]);

  return { detail: detail?.run.id === runId ? detail : null, gone, unreachable: failures >= 3, refresh };
}
