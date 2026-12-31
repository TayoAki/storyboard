"use client";

import { BOOKING_LIMITS, offsetLabel, rangeLabel, writeIcs, zoneName } from "@app/core";
import { useState } from "react";
import { Alert, Button, Card, DescriptionList, DownloadButton, Field, FormActions, Grid, Input, LinkButton, Row, Spinner, Stack, Textarea } from "@/components/ui";
import { SlotPicker, useOwnZone, type LoadSlots } from "./SlotPicker";

/** What a signed-out guest uses: book, cancel, choose another time. */

type Booked = { typeName: string; hostName: string; start: string; end: string; location: string; emailed: boolean; links: { cancel: string; reschedule: string } };
type Reply<T> = { ok: true; data: T } | { ok: false; error: string; why?: string };
async function post<T>(url: string, body: unknown): Promise<Reply<T>> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const data = await response.json().catch(() => null);
    return response.ok ? { ok: true, data } : { ok: false, error: typeof data?.error === "string" ? data.error : "Something went wrong. Please try again.", why: data?.why };
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection and try again." };
  }
}
const loadWith = (extra: object): LoadSlots => async (from, days) => {
  const result = await post<{ slots: string[] }>("/api/book/slots", { ...extra, from, days });
  return result.ok ? result.data : { error: result.error };
};
const when = (start: string, end: string, zone: string) => `${rangeLabel(new Date(start), new Date(end), zone)} (${zoneName(zone)}, ${offsetLabel(new Date(start), zone)})`;

function Confirmed({ booked, zone, moved }: { booked: Booked; zone: string; moved?: boolean }) {
  const file = () => writeIcs({ name: booked.typeName, now: new Date(), events: [{
    uid: `${booked.start}-${booked.links.cancel.slice(-12)}@inbox-app`, title: `${booked.typeName} with ${booked.hostName}`, description: "", location: booked.location, allDay: false, startsAt: new Date(booked.start), endsAt: new Date(booked.end), startDate: null, endDate: null,
    timezone: "UTC", repeat: null, exdates: [], occurrenceKey: null, busy: true, attendees: [],
  }] });
  return (
    <Card>
      <Stack gap={4}>
        <Alert tone="good" title={moved ? "Your booking has a new time" : "You are booked"}>{booked.emailed ? "An email with these details is on its way to you." : "We cannot send you an email this time, so keep the links below."}</Alert>
        <DescriptionList items={[{ term: "What", detail: `${booked.typeName} with ${booked.hostName}` }, { term: "When", detail: when(booked.start, booked.end, zone) }, ...(booked.location ? [{ term: "Where", detail: booked.location }] : [])]} />
        <Row>
          <DownloadButton filename="booking.ics" type="text/calendar" content={file}>Add to my calendar</DownloadButton>
          <LinkButton href={booked.links.reschedule}>Choose another time</LinkButton>
          <LinkButton href={booked.links.cancel}>Cancel</LinkButton>
        </Row>
      </Stack>
    </Card>
  );
}

export function BookForm({ handle, slug, minutes, hostZone, zones }: { handle: string; slug: string; minutes: number; hostZone: string; zones: string[] }) {
  const [zone, setZone, ready] = useOwnZone(hostZone);
  const [slot, setSlot] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", note: "" });
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const [booked, setBooked] = useState<Booked | null>(null);
  const [reload, setReload] = useState(0);
  if (booked) return <Confirmed booked={booked} zone={zone} />;
  if (!ready) return <Spinner label="Loading free times" />;
  const list = zones.includes(zone) ? zones : [zone, ...zones];
  const end = slot && new Date(Date.parse(slot) + minutes * 60_000).toISOString();
  return (
    <Stack gap={5}>
      <Card title="Pick a time"><SlotPicker load={loadWith({ handle, slug })} minutes={minutes} value={slot} onChange={(next) => { setSlot(next); setState({}); }} zone={zone} onZone={setZone} zones={list} reload={reload} /></Card>
      {state.error && !slot && <Alert tone="warn">{state.error}</Alert>}
      {slot && (
        <Card title="Your details" description={when(slot, end!, zone)}>
          <form onSubmit={async (event) => {
            event.preventDefault();
            setState({ busy: true });
            const result = await post<Booked>("/api/book/create", { handle, slug, start: slot, ...form, timezone: zone });
            if (result.ok) return setBooked(result.data);
            setState({ error: result.error });
            if (result.why === "taken") { setSlot(null); setReload((n) => n + 1); }
          }}>
            <Stack gap={4}>
              <Grid min={220} style={{ alignItems: "start" }}>
                <Field label="Your name" required><Input autoComplete="name" value={form.name} maxLength={BOOKING_LIMITS.guestName} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
                <Field label="Your email" required hint="The confirmation goes here."><Input type="email" autoComplete="email" value={form.email} maxLength={254} onChange={(event) => setForm({ ...form, email: event.target.value })} /></Field>
              </Grid>
              <Field label="Anything to know beforehand" optional><Textarea rows={3} value={form.note} maxLength={BOOKING_LIMITS.guestNote} onChange={(event) => setForm({ ...form, note: event.target.value })} /></Field>
              <FormActions error={state.error}><Button type="submit" variant="primary" loading={state.busy}>Book this time</Button></FormActions>
            </Stack>
          </form>
        </Card>
      )}
    </Stack>
  );
}

export type Linked = { typeName: string; hostName: string; start: string; end: string; location: string; guestZone: string };
export const LinkedDetails = ({ booking }: { booking: Linked }) => (
  <DescriptionList items={[{ term: "What", detail: `${booking.typeName} with ${booking.hostName}` }, { term: "When", detail: when(booking.start, booking.end, booking.guestZone) }, ...(booking.location ? [{ term: "Where", detail: booking.location }] : [])]} />
);

/** Opening the link changes nothing; pressing the button does. Mail programs open links by themselves. */
export function CancelBooking({ token, booking }: { token: string; booking: Linked }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: boolean }>({});
  if (state.done) return <Card><Alert tone="good" title="Your booking is cancelled">{booking.hostName} sees that the time is free again.</Alert></Card>;
  return (
    <Card>
      <Stack gap={4}>
        <LinkedDetails booking={booking} />
        <FormActions error={state.error}>
          <Button variant="danger" loading={state.busy} onClick={async () => {
            setState({ busy: true });
            const result = await post("/api/book/cancel", { token });
            setState(result.ok ? { done: true } : { error: result.error });
          }}>Cancel this booking</Button>
        </FormActions>
        <span className="ui-muted">To keep it, close this page.</span>
      </Stack>
    </Card>
  );
}

export function RescheduleBooking({ token, booking, minutes, zones }: { token: string; booking: Linked; minutes: number; zones: string[] }) {
  const [zone, setZone, ready] = useOwnZone(booking.guestZone);
  const [slot, setSlot] = useState<string | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const [booked, setBooked] = useState<Booked | null>(null);
  const [reload, setReload] = useState(0);
  if (booked) return <Confirmed booked={booked} zone={zone} moved />;
  return (
    <Stack gap={5}>
      <Card title="Your booking now"><LinkedDetails booking={booking} /></Card>
      <Card title="Pick a new time" footer={slot ? <><span style={{ flex: "1 1 220px" }}>{when(slot, new Date(Date.parse(slot) + minutes * 60_000).toISOString(), zone)}</span><Button variant="primary" loading={state.busy} onClick={async () => {
        setState({ busy: true });
        const result = await post<Booked>("/api/book/reschedule", { token, start: slot });
        if (result.ok) return setBooked(result.data);
        setState({ error: result.error });
        if (result.why === "taken") { setSlot(null); setReload((n) => n + 1); }
      }}>Move to this time</Button></> : undefined}>
        <Stack gap={4}>
          {ready ? <SlotPicker load={loadWith({ token })} minutes={minutes} value={slot} onChange={(next) => { setSlot(next); setState({}); }} zone={zone} onZone={setZone} zones={zones.includes(zone) ? zones : [zone, ...zones]} reload={reload} /> : <Spinner label="Loading free times" />}
          {state.error && <Alert tone="bad">{state.error}</Alert>}
        </Stack>
      </Card>
    </Stack>
  );
}
