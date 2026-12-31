"use client";

import type { ReportHours } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Checkbox, Field, FormActions, Grid, Input, Row, Select, Stack, Switch, useApi, useConfirm, useToast } from "@/components/ui";

type Reading = "running" | "stopped" | "finished";

/** Read further back, stop, carry on, or look for new mail now. */
export function ScanControls({ reading, updating }: { reading: Reading; updating: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [back, setBack] = useState("all");
  const run = async (body: Record<string, string>, done: string) => {
    const result = await api.run("/api/reports/scan", { body });
    if (result.ok) toast.success(done);
    else toast.error("That did not work", result.error);
  };
  return (
    <Stack gap={4}>
      <Row>
        {reading === "running" && <Button onClick={() => run({ action: "stop" }, "Stopping after this page")} loading={api.busy}>Stop reading</Button>}
        {reading === "stopped" && <Button variant="primary" onClick={() => run({ action: "resume" }, "Carrying on")} loading={api.busy}>Carry on reading</Button>}
        <Button icon="refresh" disabled={updating} onClick={() => run({ action: "update" }, "Checking for new mail")} loading={api.busy}>Check for new mail now</Button>
      </Row>
      {reading !== "running" && (
        <Row align="end">
          <Field label="Read past mail, back to"><Select value={back} onChange={(event) => setBack(event.target.value)} options={[{ value: "3m", label: "Three months ago" }, { value: "12m", label: "One year ago" }, { value: "36m", label: "Three years ago" }, { value: "all", label: "The beginning" }]} /></Field>
          <Button onClick={() => run({ action: "start", back }, "Reading your mail")} loading={api.busy}>Read</Button>
        </Row>
      )}
    </Stack>
  );
}

const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const;

export function HoursForm({ hours, timezone }: { hours: ReportHours; timezone: string }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState(hours);
  const set = (patch: Partial<ReportHours>) => setForm((now) => ({ ...now, ...patch }));
  const problem = form.days.length === 0 ? "Choose at least one day of the week." : form.end <= form.start ? "The end must be later than the start." : null;
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if (!problem && (await api.run("/api/reports/settings", { method: "PUT", body: form })).ok) toast.success("Working hours saved"); }}>
      <Stack gap={4}>
        <Switch label="Count only my working hours in my response times" checked={form.useWorkingHours} onChange={(event) => set({ useWorkingHours: event.target.checked })} />
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>Working days</legend>
          <Row gap={3}>{DAYS.map(([day, label]) => <Checkbox key={day} label={label} checked={form.days.includes(day)} onChange={(event) => set({ days: event.target.checked ? [...form.days, day] : form.days.filter((other) => other !== day) })} />)}</Row>
        </fieldset>
        <Grid min={160}>
          <Field label="From"><Input type="time" required value={form.start} onChange={(event) => set({ start: event.target.value.slice(0, 5) })} /></Field>
          <Field label="To"><Input type="time" required value={form.end} onChange={(event) => set({ end: event.target.value.slice(0, 5) })} /></Field>
        </Grid>
        <div className="ui-muted">In your account’s time zone, {timezone.replace(/_/g, " ")}. Goals that count working hours use these times too, even with the switch off.</div>
        <FormActions error={problem ?? api.error}><Button type="submit" variant="primary" loading={api.busy} disabled={problem !== null}>Save</Button></FormActions>
      </Stack>
    </form>
  );
}

export function TurnOff({ messages }: { messages: number }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  return (
    <Row><Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: "Turn reports off and delete their data?", message: `What is known about ${messages.toLocaleString("en")} emails and the daily inbox counts are deleted. The inbox counts cannot be brought back. Your mail, goals and saved reports stay; nothing is emailed while reports are off.`, confirmLabel: "Turn off and delete", danger: true }))) return;
      const result = await api.run("/api/reports/settings", { method: "DELETE" });
      if (!result.ok) return void toast.error("That did not work", result.error);
      toast.success("Reports are off");
      router.push("/reports");
    }}>Turn off and delete</Button></Row>
  );
}
