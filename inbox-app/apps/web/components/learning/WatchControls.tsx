"use client";

import { useState } from "react";
import { Alert, Button, Card, Stack, Switch, useApi, useToast } from "@/components/ui";

/** Starts watching from the learning screen. */
export function StartWatching() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button variant="primary" loading={api.busy} onClick={async () => {
      const result = await api.run("/api/learning/settings", { method: "PUT", body: { enabled: true, autoLearn: false } });
      if (result.ok) toast.success("Watching from now on", "What you did before this moment is not looked at.");
      else toast.error("Could not start", result.error);
    }}>
      Start watching
    </Button>
  );
}

export function CheckNow() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button icon="refresh" loading={api.busy} onClick={async () => {
      const result = await api.run("/api/learning/check");
      if (result.ok) toast.success("Looking now", "This page updates by itself.");
      else toast.error("Could not look", result.error);
    }}>
      Check now
    </Button>
  );
}

/** The two switches. Each applies at once. */
export function WatchSettings({ enabled, autoLearn }: { enabled: boolean; autoLearn: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [now, setNow] = useState({ enabled, autoLearn });
  async function save(next: typeof now) {
    const before = now;
    const wanted = { enabled: next.enabled, autoLearn: next.enabled && next.autoLearn };
    setNow(wanted);
    const result = await api.run("/api/learning/settings", { method: "PUT", body: wanted });
    if (result.ok) return void toast.success("Saved");
    setNow(before);
    toast.error("Could not save", result.error);
  }
  return (
    <Card title="Settings">
      <Stack gap={4}>
        <Switch
          label="Notice what I do in my own mail program"
          hint="Labels you add or take off, archiving, and spam. Starts from the moment you turn it on."
          checked={now.enabled} disabled={api.busy} onChange={(event) => save({ ...now, enabled: event.target.checked })}
        />
        <Switch
          label="Learn automatically"
          hint="Apply suggestions without asking. You can undo each one."
          checked={now.autoLearn} disabled={api.busy || !now.enabled} onChange={(event) => save({ ...now, autoLearn: event.target.checked })}
        />
        {now.autoLearn && (
          <Alert tone="info" title="What this can and cannot do">
            It can stop a rule from matching one sender, and add one sender to a rule that only tidies up. It never adds a sender to a rule that can reply, forward or email leads: those stay suggestions for you to decide.
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
