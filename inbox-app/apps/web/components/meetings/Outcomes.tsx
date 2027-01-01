"use client";

import { clock, dueLabel, MEETING_LIMITS, meetingHref } from "@app/core";
import type { ActionItem, Decision, FromRecording, MeetingWho } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Checkbox, Field, FormActions, Grid, Input, Row, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import styles from "./meetings.module.css";

/** Decisions and action items: lines with a few buttons, used on the meeting page and in the lists. */

type Source = { ref: string; title: string; when: string };
const SourceLink = ({ source }: { source?: Source }) => (source ? <span className="ui-muted"><Link href={meetingHref(source.ref)}>{source.title}</Link>, {source.when}</span> : null);

const Said = ({ from }: { from: FromRecording }) => (from ? <Link className="ui-muted" href={`/meetings/recorded/${from.recordingId}#at-${from.atMs}`} title="Go to where this was said">said at {clock(from.atMs)}</Link> : null);

function useLine(kind: "decisions" | "actions", id: string) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const url = `/api/meetings/${kind}/${id}`;
  return {
    busy: api.busy,
    change: async (body: object) => { const result = await api.run(url, { method: "PATCH", body }); if (!result.ok) toast.error("That did not work", result.error); return result.ok; },
    remove: async (text: string) => {
      if (!(await confirm({ title: "Delete this line?", message: text, confirmLabel: "Delete", danger: true }))) return;
      const result = await api.run(url, { method: "DELETE" });
      if (!result.ok) toast.error("That did not work", result.error);
    },
  };
}

export function DecisionLine({ decision, source }: { decision: Decision; source?: Source }) {
  const line = useLine("decisions", decision.id);
  const [text, setText] = useState<string | null>(null);
  if (text !== null) {
    return (
      <form onSubmit={async (event) => { event.preventDefault(); if (await line.change({ text })) setText(null); }}>
        <Stack gap={2}>
          <Input aria-label="Decision" value={text} maxLength={MEETING_LIMITS.line} onChange={(event) => setText(event.target.value)} />
          <Row><Button size="sm" type="submit" variant="primary" loading={line.busy}>Save</Button><Button size="sm" onClick={() => setText(null)}>Cancel</Button></Row>
        </Stack>
      </form>
    );
  }
  return (
    <Stack gap={1}>
      <div><span className={decision.reversedAt ? styles.done : undefined}>{decision.text}</span> {decision.reversedAt && <Badge tone="warn">Taken back</Badge>} <Said from={decision.from} /></div>
      <SourceLink source={source} />
      <Row>
        <Button size="sm" variant="ghost" icon="edit" onClick={() => setText(decision.text)}>Edit</Button>
        <Button size="sm" variant="ghost" icon="undo" loading={line.busy} onClick={() => line.change({ reversed: !decision.reversedAt })}>{decision.reversedAt ? "It stands again" : "Take back"}</Button>
        <Button size="sm" variant="ghost" icon="trash" onClick={() => line.remove(decision.text)}>Delete</Button>
      </Row>
    </Stack>
  );
}
export function DecisionsCard({ meetingRef, decisions }: { meetingRef: string; decisions: Decision[] }) {
  const api = useApi();
  const [text, setText] = useState("");
  return (
    <Card title="Decisions" id="decisions">
      <Stack gap={4}>
        {decisions.length > 0 && <ul className={styles.lines}>{decisions.map((decision) => <li key={decision.id}><DecisionLine decision={decision} /></li>)}</ul>}
        <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run(`/api${meetingHref(meetingRef, "decisions")}`, { body: { text } })).ok) setText(""); }}>
          <Stack gap={3}>
            <Field label="What was decided"><Input value={text} maxLength={MEETING_LIMITS.line} onChange={(event) => setText(event.target.value)} /></Field>
            <FormActions error={api.error}><Button type="submit" loading={api.busy} disabled={!text.trim()}>Add decision</Button></FormActions>
          </Stack>
        </form>
      </Stack>
    </Card>
  );
}

type Form = { text: string; owner: string; name: string; dueOn: string };
const EMPTY: Form = { text: "", owner: "us", name: "", dueOn: "" };
const formOf = (action: ActionItem): Form => ({ text: action.text, owner: action.ownerEmail ?? (action.ownerName ? "name" : "us"), name: action.ownerEmail ? "" : action.ownerName, dueOn: action.dueOn ?? "" });
const bodyOf = (form: Form) => ({ text: form.text, dueOn: form.dueOn || null, owner: form.owner === "us" ? { kind: "us" } : form.owner === "name" ? { kind: "name", name: form.name } : { kind: "person", email: form.owner } });

function ActionFields({ form, onChange, people }: { form: Form; onChange: (form: Form) => void; people: MeetingWho[] }) {
  const set = (patch: Partial<Form>) => onChange({ ...form, ...patch });
  const known = form.owner === "us" || form.owner === "name" || people.some((person) => person.email === form.owner);
  return (
    <>
      <Field label="What has to be done"><Input value={form.text} maxLength={MEETING_LIMITS.line} onChange={(event) => set({ text: event.target.value })} /></Field>
      <Grid min={170}>
        <Field label="Who"><Select value={form.owner} onChange={(event) => set({ owner: event.target.value })} options={[{ value: "us", label: "Me" }, ...people.map((person) => ({ value: person.email, label: person.name || person.email })), ...(known ? [] : [{ value: form.owner, label: form.owner }]), { value: "name", label: "Someone else" }]} /></Field>
        {form.owner === "name" && <Field label="Their name"><Input value={form.name} maxLength={80} onChange={(event) => set({ name: event.target.value })} /></Field>}
        <Field label="By when" optional><Input type="date" value={form.dueOn} onChange={(event) => set({ dueOn: event.target.value })} /></Field>
      </Grid>
    </>
  );
}

export function ActionLine({ action, today, people, source }: { action: ActionItem; today: string; people: MeetingWho[]; source?: Source }) {
  const line = useLine("actions", action.id);
  const [form, setForm] = useState<Form | null>(null);
  const due = action.dueOn ? dueLabel(action.dueOn, today) : null;
  if (form) {
    return (
      <form onSubmit={async (event) => { event.preventDefault(); if (await line.change(bodyOf(form))) setForm(null); }}>
        <Stack gap={3}>
          <ActionFields form={form} onChange={setForm} people={people} />
          <Row><Button size="sm" type="submit" variant="primary" loading={line.busy}>Save</Button><Button size="sm" onClick={() => setForm(null)}>Cancel</Button></Row>
        </Stack>
      </form>
    );
  }
  return (
    <Stack gap={1}>
      <Checkbox checked={action.doneAt !== null} disabled={line.busy} onChange={(event) => line.change({ done: event.target.checked })} label={<span className={action.doneAt ? styles.done : undefined}>{action.text}</span>} />
      <Row>
        <Badge>{action.ownerName || action.ownerEmail || "Me"}</Badge>
        {due && !action.doneAt && <Badge tone={due.late ? "bad" : due.soon ? "warn" : "neutral"}>{due.text}</Badge>}
        <Said from={action.from} />
        <SourceLink source={source} />
        <Button size="sm" variant="ghost" icon="edit" onClick={() => setForm(formOf(action))}>Edit</Button>
        <Button size="sm" variant="ghost" icon="trash" onClick={() => line.remove(action.text)}>Delete</Button>
      </Row>
    </Stack>
  );
}
export function ActionsCard({ meetingRef, actions, people, today }: { meetingRef: string; actions: ActionItem[]; people: MeetingWho[]; today: string }) {
  const api = useApi();
  const [form, setForm] = useState(EMPTY);
  return (
    <Card title="Action items" id="actions">
      <Stack gap={4}>
        {actions.length > 0 && <ul className={styles.lines}>{actions.map((action) => <li key={action.id}><ActionLine action={action} today={today} people={people} /></li>)}</ul>}
        <form onSubmit={async (event) => { event.preventDefault(); if ((await api.run(`/api${meetingHref(meetingRef, "actions")}`, { body: bodyOf(form) })).ok) setForm({ ...EMPTY, owner: form.owner, name: form.name }); }}>
          <Stack gap={3}>
            <ActionFields form={form} onChange={setForm} people={people} />
            <FormActions error={api.error}><Button type="submit" loading={api.busy} disabled={!form.text.trim()}>Add action item</Button></FormActions>
          </Stack>
        </form>
      </Stack>
    </Card>
  );
}
