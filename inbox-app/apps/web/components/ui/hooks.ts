"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export type ApiResult<T = unknown> = { ok: true; data: T; error: null } | { ok: false; data: null; error: string };
export type ApiOptions = { method?: "POST" | "PATCH" | "PUT" | "DELETE" | "GET"; body?: unknown };

/** Calls a JSON API route. Never throws: returns the server's `error` text (or a plain fallback) on failure. */
export async function apiRequest<T = unknown>(url: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      method: options.method ?? "POST",
      headers: options.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data: data as T, error: null };
    const message = data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string" ? (data as { error: string }).error : null;
    return { ok: false, data: null, error: message ?? `Request failed (${response.status})` };
  } catch {
    return { ok: false, data: null, error: "Could not reach the server. Check your connection and try again." };
  }
}

/**
 * Runs API calls from a client component: tracks `busy`, keeps the last `error`
 * text, and refreshes the page's server data after each call (pass
 * `refresh: false` to skip it).
 */
export function useApi() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <T = unknown>(url: string, options: ApiOptions & { refresh?: boolean } = {}): Promise<ApiResult<T>> => {
      setBusy(true);
      const result = await apiRequest<T>(url, options);
      setBusy(false);
      setError(result.error);
      if (options.refresh !== false) router.refresh();
      return result;
    },
    [router],
  );
  const clearError = useCallback(() => setError(null), []);
  return { run, busy, error, clearError };
}

/** Open/closed state for dialogs, drawers and anything else that toggles. */
export function useDisclosure(initial = false) {
  const [open, setOpen] = useState(initial);
  const onOpen = useCallback(() => setOpen(true), []);
  const onClose = useCallback(() => setOpen(false), []);
  const onToggle = useCallback(() => setOpen((value) => !value), []);
  return { open, setOpen, onOpen, onClose, onToggle };
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName));
}

/**
 * Page-level keyboard shortcuts. Keys are written like "j", "?", "Escape",
 * "mod+k" (Cmd on Mac, Ctrl elsewhere), "shift+a", "alt+n". Shortcuts do not
 * fire while the user is typing in a field (unless `allowInInputs`), or while a
 * dialog is open (unless `allowInDialogs`).
 */
export function useHotkeys(
  keys: Record<string, (event: KeyboardEvent) => void>,
  options: { enabled?: boolean; allowInInputs?: boolean; allowInDialogs?: boolean } = {},
) {
  const latest = useRef(keys);
  latest.current = keys;
  const { enabled = true, allowInInputs = false, allowInDialogs = false } = options;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!allowInInputs && isTyping(event.target)) return;
      if (!allowInDialogs && document.querySelector(".ui-overlay")) return;
      for (const [combo, handler] of Object.entries(latest.current)) {
        const parts = combo.toLowerCase().split("+");
        const key = parts.pop() ?? "";
        const mod = parts.includes("mod");
        const shift = parts.includes("shift");
        const alt = parts.includes("alt");
        if (event.key.toLowerCase() !== key) continue;
        if (mod !== (event.metaKey || event.ctrlKey)) continue;
        if (alt !== event.altKey) continue;
        // Shifted symbols such as "?" arrive with shiftKey set, so only letters and named keys check shift.
        if ((key.length > 1 || /[a-z0-9]/.test(key)) && shift !== event.shiftKey) continue;
        event.preventDefault();
        handler(event);
        return;
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled, allowInInputs, allowInDialogs]);
}
