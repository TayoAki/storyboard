"use client";

import { addDays, clockMinutes, describeRepeat, formatRepeat, minutesToClock, parseRepeat, WEEKDAY_LONG, weekdayOf, zoneName, type RepeatRule } from "@app/core";
import type { EventInput } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Field, FormActions, Grid, Input, NumberInput, Radio, Row, Select, Stack, TagInput, Textarea, useApi, useToast } from "@/components/ui";

export type EventFormProps = {
  /** Set when changing an event. */
  id?: string;
  initial: EventInput;
  calendars: { id: string; name: string }[];
  zones: string[];
  /** The date of a series this form is about, and what that date is in words. */
  occurrence?: { key: string; label: string };
  /** The event repeats, so changing its times also restarts its single dates. */
  series?: boolean;
  back: string;
};

type Repeat = "none" | "daily" | "weekly" | "workdays" | "monthly" | "monthlyDay" | "yearly" | "custom";
const nth = (day: string) => Math.ceil(Number(day.slice(8, 10)) / 7);
const NTH = ["", "first", "second", "third", "fourth", "last"];

/** The simple repeat a choice stands for, on a start date. */
function ruleFor(choice: Repeat, day: string, interval: number, weekdays: number[]): RepeatRule | null {
  const base = { interval, weekStart: 1 };
  if (choice === "daily") return { ...base, freq: "DAILY" };
  if (choice === "weekly") return { ...base, freq: "WEEKLY", byDay: (weekdays.length ? weekdays : [weekdayOf(day)]).map((one) => ({ day: one })) };
  if (choice === "workdays") return { ...base, interval: 1, freq: "WEEKLY", byDay: [1, 2, 3, 4, 5].map((one) => ({ day: one })) };
  if (choice === "monthly") return { ...base, freq: "MONTHLY" };
  if (choice === "monthlyDay") return { ...base, freq: "MONTHLY", byDay: [{ day: weekdayOf(day), n: nth(day) === 5 ? -1 : nth(day) }] };
  if (choice === "yearly") return { ...base, freq: "YEARLY" };
  return null;
}
function choiceFor(rule: RepeatRule | null, day: string): Repeat {
  if (!rule) return "none";
  const bare = (one: RepeatRule) => formatRepeat({ ...one, count: undefined, until: undefined, weekStart: 1 });
  for (const choice of ["workdays", "daily", "monthly", "monthlyDay", "yearly"] as const) if (bare(ruleFor(choice, day, rule.interval, [])!) === bare(rule)) return choice;
  if (rule.freq === "WEEKLY" && !rule.byMonth) return "weekly";
  return "custom";
}

export function EventForm({ id, initial, calendars, zones, occurrence, series, back }: EventFormProps) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<EventInput>) => setForm((now) => ({ ...now, ...patch }));
  const start = useMemo(() => { const parsed = initial.repeat ? parseRepeat(initial.repeat) : null; return parsed?.ok ? parsed.rule : null; }, [initial.repeat]);
  const [repeat, setRepeat] = useState<Repeat>(() => choiceFor(start, initial.startDay));
  const [interval, setInterval] = useState(start?.interval ?? 1);
  const [weekdays, setWeekdays] = useState<number[]>(() => start?.byDay?.map((entry) => entry.day) ?? [weekdayOf(initial.startDay)]);
  const [ends, setEnds] = useState<"never" | "until" | "count">(start?.count ? "count" : start?.until ? "until" : "never");
  const [count, setCount] = useState(start?.count ?? 10);
  const [until, setUntil] = useState(start?.until?.slice(0, 10) ?? addDays(initial.startDay, 90));

  const built = repeat === "none" || !form.startDay ? null : repeat === "custom" ? start : ruleFor(repeat, form.startDay, Math.max(1, interval || 1), weekdays);
  // An untouched end keeps its exact moment; a date chosen here means "up to and including that day".
  const rule = built && { ...built, count: ends === "count" ? Math.max(1, count || 1) : undefined, until: ends === "until" ? (start?.until?.slice(0, 10) === until ? start.until : until) : undefined };

  /** Moving the start keeps the length. */
  const moveStart = (patch: { startDay?: string; startTime?: string }) => setForm((now) => {
    const next = { ...now, ...patch };
    if (!next.startDay || !next.startTime) return next;
    const at = (day: string, time: string) => Date.parse(`${day}T00:00:00Z`) / 60_000 + clockMinutes(time);
    const length = at(now.endDay || next.startDay, now.endTime || "00:00") - at(now.startDay || next.startDay, now.startTime || "00:00");
    const end = at(next.startDay, next.startTime) + Math.max(0, length);
    return { ...next, endDay: new Date(end * 60_000).toISOString().slice(0, 10), endTime: minutesToClock(((end % 1440) + 1440) % 1440) };
  });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = { ...form, repeat: occurrence || !rule ? null : formatRepeat(rule), ...(occurrence ? { occurrence: occurrence.key } : {}) };
    const result = await api.run<{ id: string }>(id ? `/api/calendar/events/${encodeURIComponent(id)}` : "/api/calendar/events", { method: id ? "PUT" : "POST", body, refresh: false });
    if (!result.ok) return;
    toast.success(id ? "Event saved" : "Event added");
    router.push(`/calendar/events/${encodeURIComponent(result.data.id)}`);
    router.refresh();
  };

  return (
    <form onSubmit={save}>
      <Stack gap={5}>
        {occurrence && <Alert tone="info" title={`Only ${occurrence.label} changes`}>The other dates of this event stay as they are.</Alert>}
        <Field label="Title" required><Input value={form.title} maxLength={200} onChange={(event) => set({ title: event.target.value })} data-autofocus /></Field>
        <Checkbox label="All day" checked={form.allDay} onChange={(event) => set({ allDay: event.target.checked })} />
        <Grid min={150} style={{ alignItems: "start" }}>
          <Field label="Starts" required><Input type="date" value={form.startDay} onChange={(event) => moveStart({ startDay: event.target.value })} /></Field>
          {!form.allDay && <Field label="At" required><Input type="time" value={form.startTime} onChange={(event) => moveStart({ startTime: event.target.value })} /></Field>}
          <Field label={form.allDay ? "Last day" : "Ends"} required><Input type="date" value={form.endDay} min={form.startDay} onChange={(event) => set({ endDay: event.target.value })} /></Field>
          {!form.allDay && <Field label="Until" required><Input type="time" value={form.endTime} onChange={(event) => set({ endTime: event.target.value })} /></Field>}
        </Grid>
        {!form.allDay && <Field label="Time zone" hint="The event keeps this clock time, also when the clocks change."><Select value={form.timezone} onChange={(event) => set({ timezone: event.target.value })} options={zones.map((zone) => ({ value: zone, label: zoneName(zone) }))} /></Field>}

        {!occurrence && (
          <Stack gap={3}>
            <Grid min={200} style={{ alignItems: "start" }}>
              <Field label="Repeats">
                <Select value={repeat} onChange={(event) => setRepeat(event.target.value as Repeat)} options={[
                  { value: "none", label: "Does not repeat" }, { value: "daily", label: "Every day" }, { value: "workdays", label: "Every working day" }, { value: "weekly", label: "Every week" },
                  { value: "monthly", label: `Every month on day ${Number(form.startDay.slice(8, 10)) || ""}` }, { value: "monthlyDay", label: form.startDay ? `Every month on the ${NTH[nth(form.startDay)]} ${WEEKDAY_LONG[weekdayOf(form.startDay)]}` : "Every month on a weekday" }, { value: "yearly", label: "Every year" },
                  ...(choiceFor(start, initial.startDay) === "custom" ? [{ value: "custom", label: "As it is now" }] : []),
                ]} />
              </Field>
              {["daily", "weekly", "monthly", "monthlyDay", "yearly"].includes(repeat) && <Field label={`Every how many ${{ daily: "days", weekly: "weeks", yearly: "years" }[repeat as string] ?? "months"}`}><NumberInput min={1} max={99} value={interval} onChange={(event) => setInterval(Number(event.target.value))} /></Field>}
            </Grid>
            {repeat === "weekly" && (
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="ui-sr-only">On these days</legend>
                <Row gap={4}>{[1, 2, 3, 4, 5, 6, 0].map((day) => <Checkbox key={day} label={WEEKDAY_LONG[day]!.slice(0, 3)} checked={weekdays.includes(day)} onChange={(event) => setWeekdays(event.target.checked ? [...weekdays, day].sort() : weekdays.filter((one) => one !== day))} />)}</Row>
              </fieldset>
            )}
            {repeat !== "none" && (
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ fontWeight: 500, padding: 0, marginBottom: "var(--s-2)" }}>Ends</legend>
                <Stack gap={2}>
                  <Radio name="ends" label="Never" checked={ends === "never"} onChange={() => setEnds("never")} />
                  <Row><Radio name="ends" label="On a date" checked={ends === "until"} onChange={() => setEnds("until")} />{ends === "until" && <Input type="date" aria-label="Last date" value={until} min={form.startDay} onChange={(event) => setUntil(event.target.value)} style={{ width: 170 }} />}</Row>
                  <Row><Radio name="ends" label="After a number of times" checked={ends === "count"} onChange={() => setEnds("count")} />{ends === "count" && <span style={{ width: 150 }}><NumberInput aria-label="Number of times" min={1} max={1000} value={count} onChange={(event) => setCount(Number(event.target.value))} /></span>}</Row>
                </Stack>
              </fieldset>
            )}
            {rule && <span className="ui-muted" aria-live="polite">{describeRepeat(rule)}.</span>}
            {series && <span className="ui-muted">If you change the start or the repeat, dates you changed or deleted on their own go back to the pattern.</span>}
          </Stack>
        )}

        <Grid min={240} style={{ alignItems: "start" }}>
          <Field label="Place" optional><Input value={form.location} maxLength={300} onChange={(event) => set({ location: event.target.value })} /></Field>
          {calendars.length > 1 && !occurrence && <Field label="Calendar"><Select value={form.calendarId ?? calendars[0]!.id} onChange={(event) => set({ calendarId: event.target.value })} options={calendars.map((calendar) => ({ value: calendar.id, label: calendar.name }))} /></Field>}
        </Grid>
        <Field label="People" optional hint="Email addresses, for your own overview. Nobody is invited or told."><TagInput value={form.people} onChange={(people) => set({ people })} placeholder="name@example.com" validate={(value) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : "Enter one email address.")} max={100} /></Field>
        <Field label="Notes" optional><Textarea rows={5} value={form.description} maxLength={10_000} onChange={(event) => set({ description: event.target.value })} /></Field>
        <Checkbox label="I am busy during this event" hint="Off: the time stays open for bookings." checked={form.busy} onChange={(event) => set({ busy: event.target.checked })} />
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{id ? "Save" : "Add event"}</Button>
          <Link href={back}>Cancel</Link>
        </FormActions>
      </Stack>
    </form>
  );
}
