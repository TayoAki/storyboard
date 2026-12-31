"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { SettingsView } from "./shared";

/**
 * Saves part of the settings. Like the kit's useApi, but keeps the per-field
 * messages the settings route returns, so each one shows under its own field.
 */
export function useSaveSettings() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(
    async (patch: Partial<SettingsView>): Promise<boolean> => {
      setBusy(true);
      let ok = false;
      try {
        const response = await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
        const data = await response.json().catch(() => null);
        ok = response.ok;
        setIssues(ok ? {} : (data?.issues ?? {}));
        // A problem with one field is shown at that field; anything else is shown by the form.
        setError(ok || data?.issues ? null : (data?.error ?? `Request failed (${response.status})`));
      } catch {
        setIssues({});
        setError("Could not reach the server. Check your connection and try again.");
      }
      setBusy(false);
      if (ok) router.refresh();
      return ok;
    },
    [router],
  );
  const clearIssue = useCallback((field: string) => setIssues(({ [field]: _, ...rest }) => rest), []);
  return { save, busy, issues, error, clearIssue };
}
