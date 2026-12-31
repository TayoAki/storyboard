"use client";

import { useState } from "react";
import { Button, Card, Field, FormActions, Grid, LinkButton, NumberInput, Select, Stack, Switch, useApi, useToast } from "@/components/ui";

export type Reminders = { enabled: boolean; needsReplyDays: number; waitingDays: number; channelId: string | null };
const good = (text: string) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 60;

export function RemindersForm({ settings, channels }: { settings: Reminders; channels: { id: string; name: string }[] }) {
  const api = useApi();
  const toast = useToast();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [mine, setMine] = useState(String(settings.needsReplyDays));
  const [theirs, setTheirs] = useState(String(settings.waitingDays));
  const [channel, setChannel] = useState(settings.channelId ?? "");
  const problem = (text: string) => (good(text) ? undefined : "Enter a whole number from 1 to 60.");

  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (!good(mine) || !good(theirs)) return;
      const result = await api.run("/api/replies/reminders", { method: "PUT", body: { enabled, needsReplyDays: Number(mine), waitingDays: Number(theirs), channelId: channel || null } });
      if (result.ok) toast.success("Saved");
    }}>
      <Card>
        <Stack gap={5}>
          <Switch label="Remind me about conversations that wait too long" hint="They move to a “Due” group at the top of the Replies lists." checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <Grid min={240}>
            <Field label="Days before my reply is due" error={problem(mine)}><NumberInput min={1} max={60} value={mine} onChange={(event) => setMine(event.target.value)} /></Field>
            <Field label="Days to wait for their answer" error={problem(theirs)}><NumberInput min={1} max={60} value={theirs} onChange={(event) => setTheirs(event.target.value)} /></Field>
          </Grid>
          <Field label="Also tell me in" hint="Once for each wait, and once more when a snooze ends. Several at a time come as one message.">
            <Select value={channel} onChange={(event) => setChannel(event.target.value)} options={[{ value: "", label: "Nowhere, just the lists" }, ...channels.map((item) => ({ value: item.id, label: item.name }))]} />
          </Field>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>Save</Button>
            <LinkButton href="/replies">Back to replies</LinkButton>
          </FormActions>
        </Stack>
      </Card>
    </form>
  );
}
