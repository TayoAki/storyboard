"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/ui";

export type Problem = { message: string; field?: string; issues?: Record<string, string> };

/** The kit's `apiRequest` keeps only the message of a refusal; a form also needs to know which input it is about. */
async function send(url: string, method: string, body: unknown): Promise<{ data: any } | { error: string; field?: string; issues?: Record<string, string> }> {
  try {
    const response = await fetch(url, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => null);
    return response.ok ? { data } : { error: typeof data?.error === "string" ? data.error : `Request failed (${response.status})`, field: data?.field, issues: data?.issues };
  } catch {
    return { error: "Could not reach the server. Check your connection and try again." };
  }
}

/**
 * One request to save something: keeps which input the server refused, says
 * when it worked, and refreshes the page or moves on. For a form; for a single
 * button `ApiButton` is enough.
 */
export function useSave() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function save<T = any>(url: string, options: { method?: "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; done?: string | ((data: T) => string | null); goTo?: string | ((data: T) => string); /** Show a refusal as a toast: there is no form to show it in. */ toastErrors?: boolean } = {}): Promise<T | null> {
    setBusy(true);
    setProblem(null);
    const result = await send(url, options.method ?? "POST", options.body);
    setBusy(false);
    if ("error" in result) {
      setProblem({ message: result.error, field: result.field, issues: result.issues });
      if (options.toastErrors) toast.error("That did not work", result.error);
      return null;
    }
    const words = typeof options.done === "function" ? options.done(result.data) : options.done;
    if (words) toast.success(words);
    if (options.goTo) router.push(typeof options.goTo === "function" ? options.goTo(result.data) : options.goTo);
    router.refresh();
    return result.data as T;
  }
  return { save, busy, problem, clear: () => setProblem(null) };
}
