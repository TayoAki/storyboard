"use client";

import { Button, useApi, useToast } from "@/components/ui";

/** Sandbox mailboxes only. */
export function SampleButton({ filled }: { filled: boolean }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" variant="ghost" icon="flask" loading={api.busy} onClick={async () => {
    const result = await api.run("/api/tools/sample", { method: filled ? "DELETE" : "POST" });
    if (!result.ok) toast.error("That did not work", result.error);
    else toast.success(filled ? "The sample data is gone" : "Sample data added", filled ? undefined : "Every made-up entry is marked “Sample”. None of them can be called.");
  }}>{filled ? "Remove sample data" : "Fill with sample data"}</Button>;
}
