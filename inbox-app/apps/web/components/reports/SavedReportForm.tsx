"use client";

import { REPORT_PERIOD_LABEL, REPORT_PERIODS, REPORT_SECTION_LABEL, REPORT_SECTIONS, type ReportPeriod, type ReportSectionId } from "@app/core";
import type { SavedReportInput } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, LinkButton, NumberInput, RadioGroup, Select, Stack, useApi, useToast } from "@/components/ui";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const START: SavedReportInput = { name: "", period: "last_week", sections: ["volume", "replies", "waiting", "people"], schedule: { every: "off", weekday: 1, monthDay: 1, time: "08:00" } };

export function SavedReportForm({ report = START, id, address, timezone }: { report?: SavedReportInput; id?: string; address: string; timezone: string }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState<SavedReportInput>({ name: report.name, period: report.period, sections: report.sections, schedule: report.schedule });
  const set = (patch: Partial<SavedReportInput>) => setForm((now) => ({ ...now, ...patch }));
  const schedule = (patch: Partial<SavedReportInput["schedule"]>) => set({ schedule: { ...form.schedule, ...patch } });
  const save = async () => {
    const result = await api.run<{ id: string }>(id ? `/api/reports/saved/${id}` : "/api/reports/saved", { method: id ? "PUT" : "POST", body: form });
    if (!result.ok) return;
    toast.success("Report saved");
    router.push(`/reports/saved/${result.data.id}`);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack gap={5}>
        <Card title="The report" description="The figures are worked out anew every time.">
          <Stack gap={4}>
            <Grid min={240}>
              <Field label="Name" required><Input value={form.name} maxLength={80} placeholder="Monday look back" onChange={(event) => set({ name: event.target.value })} /></Field>
              <Field label="Period"><Select value={form.period} options={REPORT_PERIODS.map((value) => ({ value, label: REPORT_PERIOD_LABEL[value] }))} onChange={(event) => set({ period: event.target.value as ReportPeriod })} /></Field>
            </Grid>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>What it shows</legend>
              <Grid min={210} gap={2}>
                {REPORT_SECTIONS.map((section: ReportSectionId) => <Checkbox key={section} label={REPORT_SECTION_LABEL[section]} checked={form.sections.includes(section)} onChange={(event) => set({ sections: REPORT_SECTIONS.filter((other) => (other === section ? event.target.checked : form.sections.includes(other))) })} />)}
              </Grid>
            </fieldset>
          </Stack>
        </Card>
        <Card title="By email" description={`Only ever to your own address, ${address}.`}>
          <Stack gap={4}>
            <RadioGroup label="Send it" name="every" value={form.schedule.every} onChange={(value) => schedule({ every: value as "off" | "week" | "month" })} options={[{ value: "off", label: "Only when I ask" }, { value: "week", label: "Every week" }, { value: "month", label: "Every month" }]} />
            {form.schedule.every !== "off" && (
              <Grid min={200}>
                {form.schedule.every === "week"
                  ? <Field label="Day"><Select value={String(form.schedule.weekday)} options={[1, 2, 3, 4, 5, 6, 0].map((day) => ({ value: String(day), label: WEEKDAYS[day]! }))} onChange={(event) => schedule({ weekday: Number(event.target.value) })} /></Field>
                  : <Field label="Day of the month" hint="1 to 28, so that every month has it."><NumberInput value={String(form.schedule.monthDay)} min={1} max={28} onChange={(event) => schedule({ monthDay: Number(event.target.value) })} /></Field>}
                <Field label="Time" hint={`${timezone.replace(/_/g, " ")} time`}><Input type="time" required value={form.schedule.time} onChange={(event) => schedule({ time: event.target.value.slice(0, 5) })} /></Field>
              </Grid>
            )}
          </Stack>
        </Card>
        <FormActions error={form.sections.length === 0 ? "Choose at least one part." : api.error}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={form.sections.length === 0}>Save</Button>
          <LinkButton href={id ? `/reports/saved/${id}` : "/reports/saved"}>Cancel</LinkButton>
        </FormActions>
      </Stack>
    </form>
  );
}

export function SendNow({ id, address, pending }: { id: string; address: string; pending: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button icon="send" loading={api.busy || pending} onClick={async () => {
      const result = await api.run(`/api/reports/saved/${id}/send-now`);
      if (result.ok) toast.success("On its way", `To ${address}`);
      else toast.error("Could not send it", result.error);
    }}>Email it to me now</Button>
  );
}

export const PrintButton = () => <Button variant="primary" icon="download" onClick={() => window.print()}>Print or save as PDF</Button>;
