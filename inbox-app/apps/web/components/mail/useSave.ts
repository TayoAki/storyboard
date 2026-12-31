"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiRequest, useToast, type ApiOptions } from "@/components/ui";

/** Send one change to the server; keep what went wrong beside the form, and which field it was about. */
export function useSave() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async <T = { id?: string }>(url: string, options: ApiOptions, then: { done: string; note?: string; go?: string }): Promise<T | null> => {
    setBusy(true);
    setProblem(null);
    const result = await apiRequest<T>(url, options);
    setBusy(false);
    if (!result.ok) {
      setProblem(result.error);
      return null;
    }
    toast.success(then.done, then.note);
    if (then.go) router.push(then.go);
    router.refresh();
    return result.data;
  };
  return { save, busy, problem, setProblem };
}
