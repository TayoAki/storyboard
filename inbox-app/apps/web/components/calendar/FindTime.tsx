"use client";

import { offerText, rangeLabel, wallParts, dayLabel, zoneName } from "@app/core";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Alert, Button, Card, Checkbox, ComposeField, EmptyState, Field, FormActions, Grid, Input, LinkButton, RecipientInput, Select, Stack, useApi, type Recipient } from "@/components/ui";

const MAX_OFFER = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Thread = { id: string; subject: string; people: string };

/** The questions at the top: they are the page's address, so a search can be bookmarked and the back button works. */
export function FindTimeFilters({ minutes, days, from, today, thread }: { minutes: number; days: number; from: string; today: string; thread: string | null }) {
  const router = useRouter();
  const go = (patch: Record<string, string>) => router.push(`/calendar/find-time?${new URLSearchParams({ minutes: String(minutes), days: String(days), from, ...(thread ? { thread } : {}), ...patch })}`);
  return (
    <Grid min={170} style={{ alignItems: "start" }}>
      <Field label="How long"><Select value={String(minutes)} onChange={(event) => go({ minutes: event.target.value })} options={[15, 30, 45, 60, 90, 120, 180].map((value) => ({ value: String(value), label: value < 60 ? `${value} minutes` : value === 60 ? "1 hour" : `${value / 60} hours` }))} /></Field>
      <Field label="Starting from"><Input type="date" min={today} value={from} onChange={(event) => event.target.value && go({ from: event.target.value })} /></Field>
      <Field label="Look at"><Select value={String(days)} onChange={(event) => go({ days: event.target.value })} options={[[3, "3 days"], [7, "1 week"], [14, "2 weeks"], [28, "4 weeks"]].map(([value, label]) => ({ value: String(value), label: String(label) }))} /></Field>
    </Grid>
  );
}

/** Choose free times, read the text, save it as a draft. */
export function FindTime({ slots, suggested, minutes, zone, zones, threads, thread, bookingLink, signOff }: { slots: string[]; suggested: string[]; minutes: number; zone: string; zones: string[]; threads: Thread[]; thread: Thread | null; bookingLink: string | null; signOff: string | null }) {
  const api = useApi();
  const [picked, setPicked] = useState<string[]>(suggested);
  const [shownIn, setShownIn] = useState(zone);
  const [withLink, setWithLink] = useState(false);
  const [threadId, setThreadId] = useState(thread?.id ?? "");
  const [to, setTo] = useState<Recipient[]>([]);
  const [subject, setSubject] = useState("");
  /** The person's own version of the text; null while it follows the choices. */
  const [edited, setEdited] = useState<string | null>(null);
  const [state, setState] = useState<{ working?: boolean; draftId?: string; error?: string }>({});
  const chosen = useMemo(() => [...picked].sort().map((slot) => new Date(slot)), [picked]);
  const text = edited ?? offerText({ slots: chosen, minutes, zone: shownIn, bookingLink: withLink ? bookingLink : null, signOff });
  const byDay = useMemo(() => {
    const days = new Map<string, string[]>();
    for (const slot of slots) { const { day } = wallParts(new Date(slot), zone); days.set(day, [...(days.get(day) ?? []), slot]); }
    return [...days];
  }, [slots, zone]);
  const all = thread && !threads.some((one) => one.id === thread.id) ? [thread, ...threads] : threads;

  const save = async () => {
    setState({ working: true });
    const result = await api.run<{ id: string }>("/api/calendar/offer", { body: { threadId: threadId || undefined, to: to.map((one) => one.email), subject, text }, refresh: false });
    if (!result.ok) return setState({ error: result.error });
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const status = await api.run<{ status: string; draftId: string | null; error: string | null }>(`/api/calendar/offer?id=${encodeURIComponent(result.data.id)}`, { method: "GET", refresh: false });
      if (status.ok && status.data.status === "done" && status.data.draftId) return setState({ draftId: status.data.draftId });
      if (status.ok && status.data.status === "failed") return setState({ error: status.data.error ?? "The draft was not saved." });
    }
    setState({ error: "The draft is taking longer than usual. Look in your drafts in a moment." });
  };

  if (slots.length === 0) return <EmptyState icon="calendar" title="No free time found" description="Try a shorter length, more days, or check your working hours." action={<LinkButton href="/calendar/hours">Working hours</LinkButton>} />;
  return (
    <Stack gap={5}>
      <Card title="Free times" description={`Within your working hours, around everything in calendars that count as busy. Choose up to ${MAX_OFFER}.`}>
        <Stack gap={4}>
          {byDay.map(([day, list]) => (
            <div key={day}>
              <h3 style={{ margin: "0 0 var(--s-2)" }}>{dayLabel(day)}</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)" }}>
                {list.map((slot) => {
                  const on = picked.includes(slot);
                  return <Button key={slot} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} disabled={!on && picked.length >= MAX_OFFER} aria-label={rangeLabel(new Date(slot), new Date(Date.parse(slot) + minutes * 60_000), zone)} onClick={() => setPicked(on ? picked.filter((one) => one !== slot) : [...picked, slot])}>{wallParts(new Date(slot), zone).time}</Button>;
                })}
              </div>
            </div>
          ))}
        </Stack>
      </Card>
      <Card title="Write to them" description="This makes a draft. Nothing is sent until you send it.">
        <Stack gap={4}>
          <Grid min={240} style={{ alignItems: "start" }}>
            <Field label="Answer in a conversation" hint="Or write a new email."><Select value={threadId} onChange={(event) => setThreadId(event.target.value)} options={[{ value: "", label: "New email" }, ...all.map((one) => ({ value: one.id, label: `${one.people}: ${one.subject || "(no subject)"}`.slice(0, 90) }))]} /></Field>
            <Field label="Show times in" hint="Choose the reader's zone if you know it."><Select value={shownIn} onChange={(event) => setShownIn(event.target.value)} options={zones.map((one) => ({ value: one, label: zoneName(one) }))} /></Field>
          </Grid>
          {!threadId && (
            <Grid min={240} style={{ alignItems: "start" }}>
              <Field label="To" required><RecipientInput value={to} onChange={setTo} placeholder="name@example.com" max={20} /></Field>
              <Field label="Subject" optional><Input value={subject} maxLength={300} placeholder="Finding a time" onChange={(event) => setSubject(event.target.value)} /></Field>
            </Grid>
          )}
          {bookingLink && <Checkbox label="Add the link to my booking page" checked={withLink} onChange={(event) => setWithLink(event.target.checked)} />}
          <Field label="Message"><ComposeField value={text} onChange={setEdited} minRows={10} maxLength={20_000} /></Field>
          {edited !== null && <Alert tone="info" actions={<Button size="sm" onClick={() => setEdited(null)}>Start again from the times</Button>}>You changed the text, so it no longer follows the times you choose above.</Alert>}
          {state.draftId ? (
            <Alert tone="good" title="Draft saved" actions={<LinkButton size="sm" variant="primary" href={`/mail/compose?draft=${encodeURIComponent(state.draftId)}`}>Open the draft</LinkButton>}>Read it, change it and send it when you are ready.</Alert>
          ) : (
            <FormActions error={state.error}><Button variant="primary" loading={state.working} disabled={chosen.length === 0 || (!threadId && to.length === 0)} onClick={save}>Save as a draft</Button></FormActions>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
