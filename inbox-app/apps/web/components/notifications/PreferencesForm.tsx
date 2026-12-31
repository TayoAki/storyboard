"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, Select, Stack, Switch, useApi, useToast } from "@/components/ui";

type Kind = "send" | "draft" | "change";
type Settings = { quiet: { on: boolean; start: string; end: string }; reviewChannelId: string | null; reviewKinds: Kind[]; reviewBundleMinutes: number };
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "send", label: "Emails that would be sent", hint: "Replies, forwards and lead emails." },
  { value: "draft", label: "Reply drafts", hint: "Drafts that would be saved, not sent." },
  { value: "change", label: "Everything else", hint: "Labels, archiving and other changes that can be undone." },
];
const PACE = [{ value: "0", label: "At once" }, { value: "30", label: "Together, every 30 minutes" }, { value: "60", label: "Together, every hour" }, { value: "240", label: "Together, every 4 hours" }];

export function PreferencesForm({ settings, channels, timezone }: { settings: Settings; channels: { id: string; name: string }[]; timezone: string }) {
  const api = useApi();
  const toast = useToast();
  const [next, setNext] = useState(settings);
  const set = (patch: Partial<Settings>) => setNext((now) => ({ ...now, ...patch }));
  const on = next.reviewChannelId !== null;

  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run("/api/notifications/settings", { method: "PUT", body: next });
      if (result.ok) toast.success("Saved");
    }}>
      <Stack gap={5}>
        <Grid min={320} gap={5}>
          <Card title="Things waiting for your approval" description="Hear about it when the review queue holds something new.">
            <Stack gap={4}>
              <Field label="Tell me in"><Select value={next.reviewChannelId ?? ""} onChange={(event) => set({ reviewChannelId: event.target.value || null })} options={[{ value: "", label: "Nowhere" }, ...channels.map((channel) => ({ value: channel.id, label: channel.name }))]} /></Field>
              {on && (
                <>
                  <Stack gap={2} role="group" aria-label="Which kinds">
                    {KINDS.map((kind) => (
                      <Checkbox key={kind.value} label={kind.label} hint={kind.hint} checked={next.reviewKinds.includes(kind.value)}
                        onChange={(event) => set({ reviewKinds: event.target.checked ? [...next.reviewKinds, kind.value] : next.reviewKinds.filter((value) => value !== kind.value) })} />
                    ))}
                  </Stack>
                  <Field label="When" hint="Only a message about a single item can have Approve and Reject buttons.">
                    <Select value={String(next.reviewBundleMinutes)} onChange={(event) => set({ reviewBundleMinutes: Number(event.target.value) })} options={PACE} />
                  </Field>
                </>
              )}
            </Stack>
          </Card>
          <Card title="Quiet hours" description="Nothing is sent in this time. What was held arrives afterwards, together.">
            <Stack gap={4}>
              <Switch label="Keep quiet every day" checked={next.quiet.on} onChange={(event) => set({ quiet: { ...next.quiet, on: event.target.checked } })} />
              {next.quiet.on && (
                <Grid min={120}>
                  <Field label="From"><Input type="time" required value={next.quiet.start} onChange={(event) => set({ quiet: { ...next.quiet, start: event.target.value } })} /></Field>
                  <Field label="Until"><Input type="time" required value={next.quiet.end} onChange={(event) => set({ quiet: { ...next.quiet, end: event.target.value } })} /></Field>
                </Grid>
              )}
              <div className="ui-muted">In your time zone, {timezone}. Change it in <Link href="/settings">Settings</Link>. Test messages are sent anyway.</div>
            </Stack>
          </Card>
        </Grid>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
      </Stack>
    </form>
  );
}
