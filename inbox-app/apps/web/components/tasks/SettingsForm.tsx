"use client";

import type { TaskSettings } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Alert, Button, Card, Checkbox, Field, FormActions, Input, Select, Stack, useApi, useToast } from "@/components/ui";

export function TaskSettingsForm({ initial, channels, zone, act }: { initial: TaskSettings; channels: { id: string; name: string }[]; zone: string; act: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<TaskSettings>) => setForm((now) => ({ ...now, ...patch }));
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ moved: number }>("/api/tasks/settings", { method: "PUT", body: form });
      if (result.ok) toast.success("Settings saved", result.data.moved ? `${result.data.moved === 1 ? "1 reminder" : `${result.data.moved} reminders`} moved to the new hour.` : undefined);
    }}>
      <Stack gap={5}>
        {!act && <Alert tone="info">Only the owner and admins can change these.</Alert>}
        <Card title="Reminders">
          <Stack gap={4}>
            <Field label="Send reminders to" hint={channels.length ? "Quiet hours and the channel’s hourly limit apply." : <>You have no channel yet. <Link href="/channels">Connect one</Link> to get reminders outside this app.</>}>
              <Select value={form.channelId ?? ""} disabled={!act} onChange={(event) => set({ channelId: event.target.value || null })} options={[{ value: "", label: "Nowhere, only show them on the Today screen" }, ...channels.map((channel) => ({ value: channel.id, label: channel.name }))]} />
            </Field>
            <Field label="Hour for reminders without a time" hint={`For “on the day” and “the day before”. In the time zone ${zone}, also when the clocks change.`}><Input type="time" value={form.remindTime} disabled={!act} onChange={(event) => set({ remindTime: event.target.value })} style={{ maxWidth: 160 }} /></Field>
          </Stack>
        </Card>
        <Card title="Suggestions from your email">
          <Stack gap={3}>
            <Checkbox label="Let the AI look for things people ask you to do" checked={form.suggestions} disabled={!act} onChange={(event) => set({ suggestions: event.target.checked })} hint="Each new email from a person is read by the AI once. What it finds waits on the Suggestions screen until you take it or turn it down." />
            <span className="ui-muted">Newsletters, automatic mail and calendar mail are left out. It uses your daily AI budget, and stops for the day when that is used up.</span>
          </Stack>
        </Card>
        {act && <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>}
      </Stack>
    </form>
  );
}
