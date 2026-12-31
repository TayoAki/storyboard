"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@/components/ui";
import { choicesIn, type Choice } from "./actions";

export type Loaded = { status: "loading" } | { status: "ready"; choices: Choice[] } | { status: "failed"; error: string };

/** The choices an API path offers (see action-fields.ts for the shapes), with a way to try again. */
export function useChoices(path: string | undefined, key?: string): Loaded & { reload: () => void } {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const load = useCallback(async () => {
    if (!path) return setLoaded({ status: "ready", choices: [] });
    setLoaded({ status: "loading" });
    const result = await apiRequest<Record<string, unknown>>(path, { method: "GET" });
    const choices = result.ok ? choicesIn(result.data, key) : null;
    if (choices) setLoaded({ status: "ready", choices });
    else setLoaded({ status: "failed", error: result.ok ? "The list came back in an unexpected form." : result.error });
  }, [path, key]);
  useEffect(() => void load(), [load]);
  return { ...loaded, reload: () => void load() };
}

/** The choices plus what is saved now: a saved value is never dropped because the list failed to load or no longer has it. */
export function withSaved(loaded: Loaded, saved: string[], nameOf: (value: string) => string): Choice[] {
  const choices = loaded.status === "ready" ? loaded.choices : [];
  const missing = saved.filter((value) => value && !choices.some((choice) => choice.value.toLowerCase() === value.toLowerCase()));
  return [...choices, ...missing.map((value) => ({ value, label: loaded.status === "ready" ? `${nameOf(value)} (no longer in the list)` : nameOf(value) }))];
}
