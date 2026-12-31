"use client";

import { DIGEST_SECTIONS, type DigestSectionId } from "@app/core";
import type { DigestSettings } from "@app/db";
import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Field, FormActions, Grid, Input, Row, Select, Stack, useApi, useToast } from "@/components/ui";

const SECTION_TEXT: Record<DigestSectionId, { label: string; hint: string }> = {
  handled: { label: "Handled for you", hint: "What each rule did, grouped by rule." },
  waiting: { label: "Waiting for your approval", hint: "Everything in the review queue." },
  failed: { label: "Did not work", hint: "Actions that failed and emails that could not be processed." },
  leads: { label: "Leads emailed", hint: "Who received your lead template." },
};

function zoneList(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    // Older browsers: offer just the saved zone and UTC.
  }
  return [...new Set(["UTC", current, ...zones])];
}

export function DigestSettingsForm({ settings, saved }: { settings: DigestSettings; saved: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [sendTime, setSendTime] = useState(settings.sendTime);
  const [timezone, setTimezone] = useState(settings.timezone);
  const [sections, setSections] = useState<DigestSectionId[]>(settings.sections);
  const [sendWhenEmpty, setSendWhenEmpty] = useState(settings.sendWhenEmpty);
  const [browserZone, setBrowserZone] = useState<string | null>(null);

  // The reader's own zone is only known in the browser.
  useEffect(() => setBrowserZone(Intl.DateTimeFormat().resolvedOptions().timeZone || null), []);
  const zones = useMemo(() => zoneList(timezone), [timezone]);
  const toggle = (id: DigestSectionId, on: boolean) => setSections((current) => DIGEST_SECTIONS.filter((section) => (section === id ? on : current.includes(section))));
  const noSections = sections.length === 0;

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (noSections) return;
        const result = await api.run<{ next: { runAt: string } | null }>("/api/digest/settings", { method: "PUT", body: { enabled, sendTime, timezone, sections, sendWhenEmpty } });
        if (!result.ok) return;
        const next = result.data.next;
        toast.success(enabled ? "Digest is on" : "Digest is off", next ? `Next one: ${new Date(next.runAt).toLocaleString()}` : "No digest is scheduled.");
      }}
    >
      <Stack gap={4}>
        <Checkbox label="Send me a daily digest" hint="One email a day, to your own address only." checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        <Grid min={200}>
          <Field label="Time of day">
            <Input type="time" required value={sendTime} onChange={(event) => setSendTime(event.target.value.slice(0, 5))} />
          </Field>
          <Field label="Time zone" hint={!saved && browserZone && browserZone !== timezone ? `Your device is on ${browserZone}.` : undefined}>
            <Select value={timezone} onChange={(event) => setTimezone(event.target.value)} options={zones.map((zone) => ({ value: zone, label: zone.replace(/_/g, " ") }))} />
          </Field>
        </Grid>
        {browserZone && browserZone !== timezone && (
          <Row>
            <Button size="sm" onClick={() => setTimezone(browserZone)}>
              Use my time zone ({browserZone.replace(/_/g, " ")})
            </Button>
          </Row>
        )}
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>Sections to include</legend>
          <Stack gap={2}>
            {DIGEST_SECTIONS.map((id) => (
              <Checkbox key={id} label={SECTION_TEXT[id].label} hint={SECTION_TEXT[id].hint} checked={sections.includes(id)} onChange={(event) => toggle(id, event.target.checked)} />
            ))}
          </Stack>
        </fieldset>
        <Checkbox label="Send it even when there is nothing to report" hint="Off: a day with nothing in the chosen sections is skipped and noted in the history." checked={sendWhenEmpty} onChange={(event) => setSendWhenEmpty(event.target.checked)} />
        <FormActions error={noSections ? "Choose at least one section." : api.error}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={noSections}>
            Save
          </Button>
        </FormActions>
      </Stack>
    </form>
  );
}

/** Queues one digest to the owner's own address, to see what it looks like. */
export function SendNowButton({ recipient, pending }: { recipient: string; pending: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button
      icon="send"
      loading={api.busy || pending}
      onClick={async () => {
        const result = await api.run("/api/digest/send-now");
        if (result.ok) toast.success("Test digest on its way", `To ${recipient}. It appears in the history below once sent.`);
        else toast.error("Could not send a test digest", result.error);
      }}
    >
      {pending ? "Sending" : "Send one now"}
    </Button>
  );
}
