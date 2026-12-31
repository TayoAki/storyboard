"use client";

import { DIGEST_SECTIONS, type DigestSectionId } from "@app/core";
import type { DigestSettings } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, LinkButton, MultiSelect, RadioGroup, Row, Select, Stack, useApi, useToast } from "@/components/ui";

const SECTION_TEXT: Record<DigestSectionId, { label: string; hint: string }> = {
  items: { label: "Saved for this digest", hint: "Emails your rules sent here instead of the inbox, with “Add to digest”." },
  handled: { label: "Handled for you", hint: "What each rule did, grouped by rule." },
  waiting: { label: "Waiting for your approval", hint: "Everything in the review queue." },
  failed: { label: "Did not work", hint: "Actions that failed and emails that could not be processed." },
  leads: { label: "Leads emailed", hint: "Who received your lead template." },
};
const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const;

function zoneList(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    // Older browsers: offer just the saved zone and UTC.
  }
  return [...new Set(["UTC", current, ...zones])];
}

const Group = ({ legend, children }: { legend: string; children: ReactNode }) => (
  <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
    <legend style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>{legend}</legend>
    {children}
  </fieldset>
);

export function DigestForm({ id, settings, rules }: { id: string; settings: DigestSettings; rules: { id: string; name: string; feeds: boolean }[] }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(settings);
  const [browserZone, setBrowserZone] = useState<string | null>(null);
  const set = (patch: Partial<DigestSettings>) => setForm((current) => ({ ...current, ...patch }));

  // The reader's own zone is only known in the browser.
  useEffect(() => setBrowserZone(Intl.DateTimeFormat().resolvedOptions().timeZone || null), []);
  const zones = useMemo(() => zoneList(form.timezone), [form.timezone]);
  const problem = !form.name.trim() ? "Give the digest a name."
    : form.weekdays.length === 0 ? "Choose at least one day of the week."
    : form.sections.length === 0 ? "Choose at least one section."
    : form.ruleScope === "chosen" && form.ruleIds.length === 0 ? "Choose at least one rule, or use all rules."
    : null;

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (problem) return;
        const { name, enabled, sendTime, weekdays, timezone, sections, sendWhenEmpty, ruleScope, ruleIds } = form;
        const result = await api.run<{ next: { runAt: string } | null }>(`/api/digest/${id}`, { method: "PUT", body: { name, enabled, sendTime, weekdays, timezone, sections, sendWhenEmpty, ruleScope, ruleIds } });
        if (!result.ok) return;
        const next = result.data.next;
        toast.success("Digest saved", next ? `Next one: ${new Date(next.runAt).toLocaleString()}` : "It is off, so nothing is scheduled.");
        router.push(`/digest/${id}`);
      }}
    >
      <Stack gap={5}>
        <Card title="Name and timing">
          <Stack gap={4}>
            <Checkbox label="Send this digest" hint="To your own address only." checked={form.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
            <Field label="Name" hint="Starts the subject line of the email." required>
              <Input value={form.name} maxLength={60} onChange={(event) => set({ name: event.target.value })} />
            </Field>
            <Group legend="Days">
              <Row gap={3}>
                {DAYS.map(([day, label]) => (
                  <Checkbox key={day} label={label} checked={form.weekdays.includes(day)} onChange={(event) => set({ weekdays: event.target.checked ? [...form.weekdays, day] : form.weekdays.filter((other) => other !== day) })} />
                ))}
              </Row>
            </Group>
            <Grid min={200}>
              <Field label="Time of day">
                <Input type="time" required value={form.sendTime} onChange={(event) => set({ sendTime: event.target.value.slice(0, 5) })} />
              </Field>
              <Field label="Time zone">
                <Select value={form.timezone} onChange={(event) => set({ timezone: event.target.value })} options={zones.map((zone) => ({ value: zone, label: zone.replace(/_/g, " ") }))} />
              </Field>
            </Grid>
            {browserZone && browserZone !== form.timezone && (
              <Row>
                <Button size="sm" onClick={() => set({ timezone: browserZone })}>
                  Use my time zone ({browserZone.replace(/_/g, " ")})
                </Button>
              </Row>
            )}
          </Stack>
        </Card>
        <Card title="Rules it reports on">
          <Stack gap={4}>
            <RadioGroup
              label="Rules"
              name="rule-scope"
              value={form.ruleScope}
              onChange={(value) => set({ ruleScope: value as "all" | "chosen" })}
              options={[{ value: "all", label: "All rules", hint: "Including rules you add later." }, { value: "chosen", label: "Only the rules I choose", hint: "The digest then counts and lists only those rules’ emails." }]}
            />
            {form.ruleScope === "chosen" && (
              <Field label="Chosen rules" hint="Rules marked “sends mail here” use “Add to digest”.">
                <MultiSelect label="Rules" value={form.ruleIds} onChange={(ruleIds) => set({ ruleIds })} placeholder="Choose rules" options={rules.map((rule) => ({ value: rule.id, label: rule.name, hint: rule.feeds ? "sends mail here" : undefined }))} />
              </Field>
            )}
          </Stack>
        </Card>
        <Card title="What it contains">
          <Stack gap={4}>
            <Group legend="Sections">
              <Stack gap={2}>
                {DIGEST_SECTIONS.map((section) => (
                  <Checkbox key={section} label={SECTION_TEXT[section].label} hint={SECTION_TEXT[section].hint} checked={form.sections.includes(section)} onChange={(event) => set({ sections: DIGEST_SECTIONS.filter((other) => (other === section ? event.target.checked : form.sections.includes(other))) })} />
                ))}
              </Stack>
            </Group>
            <Checkbox label="Send it even when there is nothing to report" hint="Off: a day with nothing in the chosen sections is skipped and noted in the history." checked={form.sendWhenEmpty} onChange={(event) => set({ sendWhenEmpty: event.target.checked })} />
          </Stack>
        </Card>
        <FormActions error={problem ?? api.error}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={problem !== null}>
            Save
          </Button>
          <LinkButton href={`/digest/${id}`}>Cancel</LinkButton>
        </FormActions>
      </Stack>
    </form>
  );
}
