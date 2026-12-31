"use client";

import { toSlug, type WeekHours } from "@app/core";
import type { BookingPage, BookingTypeInput } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { WeekHoursEditor } from "@/components/calendar/HoursEditor";
import { Button, Card, Checkbox, Field, FormActions, Grid, Input, NumberInput, Select, Stack, Switch, Textarea, useApi, useToast } from "@/components/ui";

export function BookingPageForm({ initial, origin, exists }: { initial: BookingPage; origin: string; exists: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<BookingPage>) => setForm({ ...form, ...patch });
  return (
    <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run("/api/booking/page", { method: "PUT", body: form })).ok) toast.success("Page saved"); }}>
      <Stack gap={4}>
        <Checkbox label="People can book on this page" hint="Off: the page does not exist for anyone. Bookings already made stay." checked={form.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
        <Field label="Address" required hint={`${origin}/book/${form.handle || "…"}${exists && form.handle !== initial.handle ? " — links you already gave out will stop working." : ""}`}><Input value={form.handle} maxLength={40} onChange={(event) => set({ handle: event.target.value.toLowerCase() })} /></Field>
        <Field label="Name your guests see" required><Input value={form.hostName} maxLength={80} onChange={(event) => set({ hostName: event.target.value })} /></Field>
        <Field label="A few words at the top" optional><Textarea rows={3} value={form.intro} maxLength={600} onChange={(event) => set({ intro: event.target.value })} /></Field>
        <Field label="Most emails to guests in 24 hours" hint="Protects your address if someone misuses the page. Past it bookings still work, and the guest is told that no email is coming."><NumberInput min={0} max={200} value={form.guestEmailCap} onChange={(event) => set({ guestEmailCap: Number(event.target.value) })} /></Field>
        <Checkbox label="Email me when a guest books, moves or cancels" checked={form.tellHost} onChange={(event) => set({ tellHost: event.target.checked })} />
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{exists ? "Save" : "Create page"}</Button></FormActions>
      </Stack>
    </form>
  );
}

const NOTICE = [[0, "None"], [60, "1 hour"], [240, "4 hours"], [720, "12 hours"], [1440, "1 day"], [2880, "2 days"], [4320, "3 days"], [10_080, "1 week"]] as const;
const options = (list: readonly (readonly [number, string])[], now: number) => [...list, ...(list.some(([value]) => value === now) ? [] : [[now, `${now} minutes`] as const])].sort((a, b) => a[0] - b[0]).map(([value, label]) => ({ value: String(value), label }));

export function BookingTypeForm({ id, initial, address, calendars, hours, weekStart }: { id?: string; initial: BookingTypeInput; address: string; calendars: { id: string; name: string }[]; hours: WeekHours; weekStart: number }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [named, setNamed] = useState(Boolean(id));
  const set = (patch: Partial<BookingTypeInput>) => setForm({ ...form, ...patch });
  const number = (key: "minutes" | "stepMinutes" | "bufferBefore" | "bufferAfter" | "horizonDays") => ({ value: form[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => set({ [key]: Number(event.target.value) }) });
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run<{ id: string }>(id ? `/api/booking/types/${id}` : "/api/booking/types", { method: id ? "PUT" : "POST", body: form, refresh: Boolean(id) });
      if (!result.ok) return;
      toast.success(id ? "Booking type saved" : "Booking type added");
      if (!id) { router.push(`/calendar/booking/${result.data.id}`); router.refresh(); }
    }}>
      <Stack gap={5}>
        <Card title="What it is">
          <Stack gap={4}>
            <Grid min={240} style={{ alignItems: "start" }}>
              <Field label="Name" required><Input value={form.name} maxLength={80} placeholder="Intro call" onChange={(event) => set({ name: event.target.value, ...(named ? {} : { slug: toSlug(event.target.value) }) })} /></Field>
              <Field label="Address" required hint={`${address}/${form.slug || "…"}`}><Input value={form.slug} maxLength={40} onChange={(event) => { setNamed(true); set({ slug: event.target.value.toLowerCase() }); }} /></Field>
            </Grid>
            <Field label="Description" optional hint="Shown on your page."><Textarea rows={3} value={form.description} maxLength={1000} onChange={(event) => set({ description: event.target.value })} /></Field>
            <Field label="Where" optional hint="An address, a phone number, a meeting link. Everyone with the page's address can read it."><Input value={form.location} maxLength={200} onChange={(event) => set({ location: event.target.value })} /></Field>
          </Stack>
        </Card>
        <Card title="Length and room">
          <Grid min={190} style={{ alignItems: "start" }}>
            <Field label="Length" hint="Minutes."><NumberInput min={5} max={480} step={5} {...number("minutes")} /></Field>
            <Field label="Offer a start every" hint="Minutes."><NumberInput min={5} max={480} step={5} {...number("stepMinutes")} /></Field>
            <Field label="Keep free before" hint="Minutes."><NumberInput min={0} max={240} step={5} {...number("bufferBefore")} /></Field>
            <Field label="Keep free after" hint="Minutes."><NumberInput min={0} max={240} step={5} {...number("bufferAfter")} /></Field>
          </Grid>
        </Card>
        <Card title="When people can book">
          <Stack gap={4}>
            <Grid min={190} style={{ alignItems: "start" }}>
              <Field label="Shortest notice"><Select value={String(form.noticeMinutes)} onChange={(event) => set({ noticeMinutes: Number(event.target.value) })} options={options(NOTICE, form.noticeMinutes)} /></Field>
              <Field label="How far ahead" hint="Days."><NumberInput min={1} max={365} {...number("horizonDays")} /></Field>
              <Field label="Most in one day"><Select value={String(form.dailyLimit ?? 0)} onChange={(event) => set({ dailyLimit: Number(event.target.value) || null })} options={[{ value: "0", label: "No limit" }, ...[...new Set([1, 2, 3, 4, 5, 6, 8, 10, 15, 20, form.dailyLimit ?? 1])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: String(value) }))]} /></Field>
            </Grid>
            <Checkbox label="Use my working hours" hint="Days off and special hours always count." checked={form.hours === null} onChange={(event) => set({ hours: event.target.checked ? null : hours })} />
            {form.hours && <WeekHoursEditor value={form.hours} onChange={(next) => set({ hours: next })} weekStart={weekStart} />}
            {calendars.length > 1 && <Field label="Put bookings in"><Select value={form.calendarId ?? ""} onChange={(event) => set({ calendarId: event.target.value || null })} options={[{ value: "", label: "The calendar for new events" }, ...calendars.map((one) => ({ value: one.id, label: one.name }))]} /></Field>}
          </Stack>
        </Card>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Add booking type"}</Button></FormActions>
      </Stack>
    </form>
  );
}

export function TypeSwitch({ id, name, enabled }: { id: string; name: string; enabled: boolean }) {
  const api = useApi();
  const toast = useToast();
  return <Switch label={<>On<span className="ui-sr-only">: {name}</span></>} checked={enabled} disabled={api.busy} onChange={async (event) => { const result = await api.run(`/api/booking/types/${id}`, { method: "PATCH", body: { enabled: event.target.checked } }); if (!result.ok) toast.error("Could not change that", result.error); }} />;
}
