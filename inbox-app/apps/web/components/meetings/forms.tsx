"use client";

import { agendaToLines, MEETING_LIMITS, meetingHref, parseAgendaLines } from "@app/core";
import type { OwnMeetingInput, TemplateInput } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, Grid, Input, Row, Select, Stack, TagInput, useApi, useConfirm, useToast } from "@/components/ui";
import { PointsField } from "./Agenda";

/** Forms and small buttons of the meetings area. */

export function OwnMeetingForm({ id, initial, zone }: { id?: string; initial: OwnMeetingInput; zone: string }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<OwnMeetingInput>) => setForm({ ...form, ...patch });
  return (
    <Card>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const result = await api.run<{ id?: string }>(id ? `/api${meetingHref(id)}` : "/api/meetings", { method: id ? "PUT" : "POST", body: form, refresh: false });
        if (!result.ok) return;
        toast.success(id ? "Meeting saved" : "Meeting added");
        router.push(meetingHref(id ?? result.data.id!));
        router.refresh();
      }}>
        <Stack gap={4}>
          <Field label="Title" required><Input value={form.title} maxLength={MEETING_LIMITS.title} onChange={(event) => set({ title: event.target.value })} data-autofocus /></Field>
          <Grid min={150}>
            <Field label="Date" required><Input type="date" value={form.day} onChange={(event) => set({ day: event.target.value })} /></Field>
            <Field label="From" required hint={zone}><Input type="time" value={form.startTime} onChange={(event) => set({ startTime: event.target.value })} /></Field>
            <Field label="To" required><Input type="time" value={form.endTime} onChange={(event) => set({ endTime: event.target.value })} /></Field>
          </Grid>
          <Field label="People" optional hint="Their email addresses. Nobody is told: this is only for your own record."><TagInput value={form.people} onChange={(people) => set({ people })} placeholder="name@example.com" /></Field>
          <Field label="Place" optional><Input value={form.location} maxLength={300} onChange={(event) => set({ location: event.target.value })} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Add meeting"}</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function DeleteMeetingButton({ id, title, written }: { id: string; title: string; written: string }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button variant="danger" icon="trash" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: `Delete “${title}”?`, message: written ? `This also deletes ${written}. It cannot be undone.` : "It cannot be undone.", confirmLabel: "Delete", danger: true }))) return;
      const result = await api.run(`/api${meetingHref(id)}`, { method: "DELETE", refresh: false });
      if (!result.ok) return toast.error("That did not work", result.error);
      toast.success("Meeting deleted");
      router.push("/meetings");
      router.refresh();
    }}>Delete meeting</Button>
  );
}

export function AttachForm({ id, options }: { id: string; options: { ref: string; label: string }[] }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [to, setTo] = useState("");
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ ref: string }>(`/api${meetingHref(id, "attach")}`, { body: { to }, refresh: false });
      if (!result.ok) return;
      toast.success("Everything was moved");
      router.push(meetingHref(result.data.ref));
      router.refresh();
    }}>
      <Stack gap={3}>
        <Field label="Move everything to" hint="Notes, agenda, decisions, action items and follow-ups move. A preparation does not: it was written for the people of this meeting."><Select value={to} onChange={(event) => setTo(event.target.value)} options={[{ value: "", label: "Choose a meeting" }, ...options.map((one) => ({ value: one.ref, label: one.label }))]} /></Field>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy} disabled={!to}>Move</Button></FormActions>
      </Stack>
    </form>
  );
}

export function PrepareButton({ meetingRef, again, waiting }: { meetingRef: string; again: boolean; waiting: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button variant={again ? "secondary" : "primary"} icon={again ? "refresh" : "zap"} loading={api.busy || waiting} onClick={async () => {
      const result = await api.run(`/api${meetingHref(meetingRef, "brief")}`);
      if (!result.ok) toast.error("Could not prepare it", result.error);
    }}>{waiting ? "Reading your emails" : again ? "Prepare again" : "Prepare this meeting"}</Button>
  );
}
export function DeleteBriefButton({ meetingRef }: { meetingRef: string }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  return (
    <Button variant="ghost" icon="trash" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: "Delete this preparation?", message: "The emails stay as they are. You can prepare the meeting again.", confirmLabel: "Delete", danger: true }))) return;
      const result = await api.run(`/api${meetingHref(meetingRef, "brief")}`, { method: "DELETE" });
      if (!result.ok) toast.error("That did not work", result.error);
    }}>Delete it</Button>
  );
}

export function TemplateForm({ id, initial }: { id?: string; initial: TemplateInput }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [about, setAbout] = useState(initial.about);
  const [lines, setLines] = useState(agendaToLines(initial.items));
  const leave = (message: string) => { toast.success(message); router.push("/meetings/templates"); router.refresh(); };
  return (
    <Card>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const result = await api.run(id ? `/api/meetings/templates/${id}` : "/api/meetings/templates", { method: id ? "PUT" : "POST", body: { name, about, items: parseAgendaLines(lines) }, refresh: false });
        if (result.ok) leave("Template saved");
      }}>
        <Stack gap={4}>
          <Field label="Name" required><Input value={name} maxLength={MEETING_LIMITS.templateName} onChange={(event) => setName(event.target.value)} data-autofocus /></Field>
          <Field label="What it is for" optional><Input value={about} maxLength={300} onChange={(event) => setAbout(event.target.value)} /></Field>
          <PointsField value={lines} onChange={setLines} />
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>Save template</Button>
            {id && <Button variant="danger" icon="trash" onClick={async () => {
              if (!(await confirm({ title: `Delete “${initial.name}”?`, message: "Agendas you made from it stay.", confirmLabel: "Delete", danger: true }))) return;
              if ((await api.run(`/api/meetings/templates/${id}`, { method: "DELETE", refresh: false })).ok) leave("Template deleted");
            }}>Delete</Button>}
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
export function AddStarter({ template }: { template: TemplateInput }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="plus" loading={api.busy} onClick={async () => { const result = await api.run("/api/meetings/templates", { body: template }); if (result.ok) toast.success("Template added"); else toast.error("That did not work", result.error); }}>Add<span className="ui-sr-only"> {template.name}</span></Button>;
}

export function MeetingSettingsForm({ initial }: { initial: { monthsBack: number; skipPeople: string[] } }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState(initial);
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run("/api/meetings/settings", { method: "PUT", body: form })).ok) toast.success("Settings saved"); }}>
      <Stack gap={4}>
        <Field label="How far back to read"><Select value={String(form.monthsBack)} onChange={(event) => setForm({ ...form, monthsBack: Number(event.target.value) })} options={[...new Set([1, 3, 6, 12, 24, 36, form.monthsBack])].sort((a, b) => a - b).map((months) => ({ value: String(months), label: months === 1 ? "1 month" : `${months} months` }))} /></Field>
        <Field label="Never read mail with" optional hint="Addresses, or an ending such as @example.com for a whole company. They count from the next preparation on."><TagInput value={form.skipPeople} onChange={(skipPeople) => setForm({ ...form, skipPeople })} placeholder="name@example.com" /></Field>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save</Button></FormActions>
      </Stack>
    </form>
  );
}

export function SampleMeetings() {
  const api = useApi();
  const toast = useToast();
  return <Row><Button icon="flask" loading={api.busy} onClick={async () => { const result = await api.run<{ meetings: number; emails: number }>("/api/meetings/sample"); if (result.ok) toast.success("Sample data added", `${result.data.meetings} meetings, one of them recorded, and ${result.data.emails} emails.`); else toast.error("Could not add sample data", result.error); }}>Fill with sample data</Button></Row>;
}
