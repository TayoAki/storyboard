"use client";

import { addDays, daysBetween, zoneName, type HourRange, type WeekHours } from "@app/core";
import { useState } from "react";
import { Button, Checkbox, Field, FormActions, Grid, Input, NumberInput, Select, Stack, useApi, useToast } from "@/components/ui";
import { RangesEditor, WeekHoursEditor } from "./HoursEditor";

export function CalendarSettingsForm({ initial, zones }: { initial: { timezone: string; weekStart: number; defaultMinutes: number }; zones: string[] }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState(initial);
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run("/api/calendar/settings", { method: "PATCH", body: form })).ok) toast.success("Settings saved"); }}>
      <Stack gap={4}>
        <Field label="Time zone" hint="The same setting as in your account: the rest of the app follows it too. Events you already have keep the zone they were made in; working hours move to the new one."><Select value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} options={zones.map((zone) => ({ value: zone, label: zoneName(zone) }))} /></Field>
        <Grid style={{ alignItems: "start" }}>
          <Field label="Weeks start on"><Select value={String(form.weekStart)} onChange={(event) => setForm({ ...form, weekStart: Number(event.target.value) })} options={[{ value: "1", label: "Monday" }, { value: "0", label: "Sunday" }, { value: "6", label: "Saturday" }]} /></Field>
          <Field label="Usual length of a new event" hint="In minutes."><NumberInput min={5} max={480} step={5} value={form.defaultMinutes} onChange={(event) => setForm({ ...form, defaultMinutes: Number(event.target.value) })} /></Field>
        </Grid>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
      </Stack>
    </form>
  );
}

export function WorkingHoursForm({ initial, weekStart }: { initial: WeekHours; weekStart: number }) {
  const api = useApi();
  const toast = useToast();
  const [hours, setHours] = useState(initial);
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run("/api/calendar/settings", { method: "PATCH", body: { hours } })).ok) toast.success("Working hours saved"); }}>
      <Stack gap={4}>
        <WeekHoursEditor value={hours} onChange={setHours} weekStart={weekStart} />
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save hours</Button></FormActions>
      </Stack>
    </form>
  );
}

/** A day off, a holiday, or other hours for a date. */
export function DayHoursForm({ today }: { today: string }) {
  const api = useApi();
  const toast = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [off, setOff] = useState(true);
  const [hours, setHours] = useState<HourRange[]>([{ start: "09:00", end: "13:00" }]);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const count = from ? daysBetween(from, to || from) + 1 : 0;
      if (count < 1 || count > 60) return setProblem(from ? "Choose from 1 to 60 days, with the last one after the first." : "Choose a date.");
      setProblem(null);
      const result = await api.run("/api/calendar/days", { body: { days: Array.from({ length: count }, (_, i) => addDays(from, i)), hours: off ? [] : hours, note } });
      if (!result.ok) return;
      toast.success(count === 1 ? "Date saved" : `${count} dates saved`);
      setFrom(""); setTo(""); setNote("");
    }}>
      <Stack gap={4}>
        <Grid min={160} style={{ alignItems: "start" }}>
          <Field label="Date" required><Input type="date" min={today} value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="Up to and including" optional><Input type="date" min={from || today} value={to} onChange={(event) => setTo(event.target.value)} /></Field>
          <Field label="Note" optional><Input value={note} maxLength={120} placeholder="Holiday" onChange={(event) => setNote(event.target.value)} /></Field>
        </Grid>
        <Checkbox label="Off all day" checked={off} onChange={(event) => setOff(event.target.checked)} />
        {!off && <RangesEditor name="these dates" value={hours} onChange={setHours} />}
        <FormActions error={problem ?? api.error}><Button type="submit" loading={api.busy} icon="plus">Add</Button></FormActions>
      </Stack>
    </form>
  );
}
