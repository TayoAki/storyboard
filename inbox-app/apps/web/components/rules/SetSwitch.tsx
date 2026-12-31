"use client";

import { Switch, useApi, useToast } from "@/components/ui";

/** Turns a whole set on or off at once. */
export function SetSwitch({ id, name, enabled }: { id: string; name: string; enabled: boolean }) {
  const api = useApi();
  const toast = useToast();
  async function toggle() {
    const result = await api.run(`/api/rules/sets/${id}`, { method: "PATCH", body: { enabled: !enabled } });
    if (result.ok) toast.success(enabled ? "Set turned off" : "Set turned on", name);
    else toast.error("Could not change the set", result.error);
  }
  return <Switch label={enabled ? "On" : "Off"} aria-label={`Set ${name} is on`} checked={enabled} disabled={api.busy} onChange={toggle} />;
}
