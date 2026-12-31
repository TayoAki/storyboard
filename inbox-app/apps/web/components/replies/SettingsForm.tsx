"use client";

import { useState } from "react";
import { Button, Card, Field, FormActions, LinkButton, NumberInput, Stack, TagInput, useApi, useToast } from "@/components/ui";

const ENTRY = /^([^\s@]+)?@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

export function SettingsForm({ overdueDays, neverTrack }: { overdueDays: number; neverTrack: string[] }) {
  const api = useApi();
  const toast = useToast();
  const [days, setDays] = useState(String(overdueDays));
  const [senders, setSenders] = useState(neverTrack);
  const number = Number(days);
  const daysError = Number.isInteger(number) && number >= 1 && number <= 60 ? undefined : "Enter a whole number from 1 to 60.";

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (daysError) return;
        const result = await api.run("/api/replies/settings", { method: "PUT", body: { overdueDays: number, neverTrack: senders } });
        if (result.ok) toast.success("Settings saved");
      }}
    >
      <Stack gap={5}>
        <Card title="Overdue" description="Conversations older than this get an Overdue badge on both lists.">
          <Field label="Days before something counts as overdue" error={daysError}>
            <NumberInput name="overdueDays" min={1} max={60} value={days} onChange={(event) => setDays(event.target.value)} style={{ maxWidth: 160 }} />
          </Field>
        </Card>
        <Card title="Senders never to track" description="Email from these people never appears on either list, and email you send them is not waited on. Conversations already on a list stay until you close them.">
          <Field label="Addresses or domains" hint="A full address (sam@vendor.com) or a whole domain (@vendor.com). Press Enter or comma after each.">
            <TagInput
              value={senders}
              onChange={(next) => setSenders(next.map((entry) => entry.toLowerCase()))}
              placeholder="sam@vendor.com"
              validate={(entry) => (ENTRY.test(entry) ? null : "Enter an email address or an @domain.")}
              max={500}
            />
          </Field>
        </Card>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>Save</Button>
          <LinkButton href="/replies">Back to replies</LinkButton>
        </FormActions>
      </Stack>
    </form>
  );
}
