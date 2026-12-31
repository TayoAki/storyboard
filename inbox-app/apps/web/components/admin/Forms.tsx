"use client";

import { REASON_MAX } from "@app/core";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, DateTimePicker, Field, FormActions, Grid, Input, Select, Stack, Textarea, useApi, useToast } from "@/components/ui";
import { INCIDENT_STATUS, TONES } from "./text";

/** One id per opened form, so pressing the button twice makes one thing. Made in the browser only. */
function useRequestId() {
  const [id, setId] = useState("");
  const renew = () => setId(crypto.randomUUID());
  useEffect(renew, []);
  return { id, renew };
}
const instant = (local: string) => (local ? new Date(local).toISOString() : null);
/** An instant as the date boxes want it, in the reader's own time zone. */
const local = (iso: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
function Why({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Field label="Why" hint="Goes in the admin log. Customers do not see it." required><Input value={value} maxLength={REASON_MAX} onChange={(event) => onChange(event.target.value)} /></Field>;
}

export type AnnouncementValues = { title: string; body: string; tone: string; startsAt: string | null; endsAt: string | null };
export function AnnouncementForm({ id, initial }: { id?: string; initial?: AnnouncementValues }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const request = useRequestId();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [tone, setTone] = useState(initial?.tone ?? "info");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [reason, setReason] = useState("");
  // Only the browser knows the reader's time zone.
  useEffect(() => { setStartsAt(local(initial?.startsAt ?? null)); setEndsAt(local(initial?.endsAt ?? null)); }, [initial?.startsAt, initial?.endsAt]);
  return (
    <Card>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const values = { title, body, tone, startsAt: instant(startsAt), endsAt: instant(endsAt), reason };
          const result = await api.run(id ? `/api/admin/announcements/${id}` : "/api/admin/announcements", { method: id ? "PUT" : "POST", body: id ? values : { id: request.id, ...values } });
          if (!result.ok) return;
          toast.success(id ? "Announcement changed" : "Announcement made");
          setReason("");
          if (!id) router.push(`/admin/announcements/${request.id}`);
        }}
      >
        <Stack gap={4}>
          <Field label="Title" required><Input value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} /></Field>
          <Field label="Text" hint="Plain text. Everyone who is signed in reads exactly this, on every screen." required><Textarea rows={4} maxLength={1000} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
          <Grid min={220}>
            <Field label="How it looks" hint="Its colour and sign."><Select value={tone} options={TONES} onChange={(event) => setTone(event.target.value)} /></Field>
            <Field label="From" hint="Empty: now."><DateTimePicker value={startsAt} onChange={setStartsAt} /></Field>
            <Field label="Until" hint="Empty: until you end it."><DateTimePicker value={endsAt} onChange={setEndsAt} /></Field>
          </Grid>
          <Why value={reason} onChange={setReason} />
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{id ? "Save changes" : "Make announcement"}</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function IncidentForm() {
  const api = useApi();
  const router = useRouter();
  const request = useRequestId();
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState("minor");
  const [startedAt, setStartedAt] = useState("");
  const [note, setNote] = useState("");
  return (
    <Card>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await api.run("/api/admin/incidents", { body: { id: request.id, title, severity, startedAt: instant(startedAt), note } });
          if (result.ok) router.push(`/admin/incidents/${request.id}`);
        }}
      >
        <Stack gap={4}>
          <Field label="What is wrong" required><Input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} /></Field>
          <Grid min={220}>
            <Field label="How bad" hint="For your own overview."><Select value={severity} options={[{ value: "minor", label: "Minor: slower or partly broken" }, { value: "major", label: "Major: customers cannot work" }]} onChange={(event) => setSeverity(event.target.value)} /></Field>
            <Field label="Since" hint="Empty: now."><DateTimePicker value={startedAt} onChange={setStartedAt} /></Field>
          </Grid>
          <Field label="First note" hint="What you see and what you are doing. Do not paste text from a customer's mail." required><Textarea rows={4} maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Open incident</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function NoteForm({ incidentId, status: current }: { incidentId: string; status: string }) {
  const api = useApi();
  const request = useRequestId();
  const [body, setBody] = useState("");
  const [status, setStatus] = useState(current);
  return (
    <Card title="Add a note" description="Notes are kept as written. To correct one, add another.">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await api.run(`/api/admin/incidents/${incidentId}/notes`, { body: { id: request.id, body, status } });
          if (!result.ok) return;
          setBody("");
          request.renew();
        }}
      >
        <Stack gap={4}>
          <Field label="Note" hint="Do not paste text from a customer's mail." required><Textarea rows={3} maxLength={4000} value={body} onChange={(event) => setBody(event.target.value)} /></Field>
          <Field label="Where it stands now"><Select value={status} options={Object.entries(INCIDENT_STATUS).map(([value, { label }]) => ({ value, label }))} onChange={(event) => setStatus(event.target.value)} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Add note</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

const price = (text: string) => (text.trim() === "" ? undefined : Number(text));
export function PriceForm({ models }: { models: string[] }) {
  const api = useApi();
  const toast = useToast();
  const [model, setModel] = useState("");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Card title="Set a price" description="What you pay, in US dollars per million tokens. Customers' own prices are not touched.">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const result = await api.run("/api/admin/prices", { method: "PUT", body: { model, inputPerMillion: price(input), outputPerMillion: price(output), reason } });
          if (!result.ok) return;
          toast.success("Price saved");
          setModel(""); setInput(""); setOutput(""); setReason("");
        }}
      >
        <Stack gap={4}>
          <Grid min={200}>
            <Field label="Model" hint="As the AI service names it." required><Input value={model} list="admin-models" maxLength={200} onChange={(event) => setModel(event.target.value)} /></Field>
            <Field label="Input" hint="What the AI reads." required><Input inputMode="decimal" value={input} onChange={(event) => setInput(event.target.value)} /></Field>
            <Field label="Output" hint="What the AI writes." required><Input inputMode="decimal" value={output} onChange={(event) => setOutput(event.target.value)} /></Field>
          </Grid>
          <datalist id="admin-models">{models.map((name) => <option key={name} value={name} />)}</datalist>
          <Why value={reason} onChange={setReason} />
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save price</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}
