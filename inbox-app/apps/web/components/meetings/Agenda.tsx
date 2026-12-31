"use client";

import { agendaToLines, MEETING_LIMITS, meetingHref, parseAgendaLines } from "@app/core";
import type { AgendaItem, MeetingTemplate } from "@app/db";
import { useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Row, Select, Stack, Textarea, useApi, useToast } from "@/components/ui";
import styles from "./meetings.module.css";

type Point = { text: string; minutes: number | null };
const total = (items: readonly Point[]) => items.reduce((sum, item) => sum + (item.minutes ?? 0), 0);

/** Agenda points, one per line. "Budget (10 min)" sets aside ten minutes. */
export function PointsField({ value, onChange, label = "Points" }: { value: string; onChange: (value: string) => void; label?: string }) {
  const points = parseAgendaLines(value);
  const minutes = total(points);
  return (
    <Field label={label} hint={<>One per line. Add the minutes in brackets if you like: Budget (10 min).{points.length > 0 && ` ${points.length} ${points.length === 1 ? "point" : "points"}${minutes ? `, ${minutes} minutes` : ""}.`}</>}>
      <Textarea rows={7} value={value} maxLength={MEETING_LIMITS.line * MEETING_LIMITS.agendaItems} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

export function AgendaCard({ meetingRef, items, templates, length }: { meetingRef: string; items: AgendaItem[]; templates: Pick<MeetingTemplate, "id" | "name" | "items">[]; length: number | null }) {
  const api = useApi();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [seen, setSeen] = useState<AgendaItem[]>(items);
  const save = (next: (Point & { id?: string; done: boolean })[], known: AgendaItem[]) => api.run(`/api${meetingHref(meetingRef, "agenda")}`, { method: "PUT", body: { items: next, seen: known.map((item) => item.id) } });
  const open = (text: string) => { setSeen(items); setDraft(text); api.clearError(); };
  const planned = total(items);

  if (draft !== null) {
    return (
      <Card title="Agenda" id="agenda">
        <form onSubmit={async (event) => {
          event.preventDefault();
          // A point whose words did not change keeps its tick.
          const left = [...seen];
          const next = parseAgendaLines(draft).map((point) => {
            const at = left.findIndex((item) => item.text === point.text);
            const same = at < 0 ? undefined : left.splice(at, 1)[0];
            return { ...point, ...(same ? { id: same.id } : {}), done: same?.done ?? false };
          });
          if (!(await save(next, seen)).ok) return;
          setDraft(null);
          toast.success("Agenda saved");
        }}>
          <Stack gap={3}>
            {templates.length > 0 && (
              <Field label="Add the points of a template"><Select value="" onChange={(event) => { const chosen = templates.find((one) => one.id === event.target.value); if (chosen) setDraft([draft.trim(), agendaToLines(chosen.items)].filter(Boolean).join("\n")); }} options={[{ value: "", label: "Choose a template" }, ...templates.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
            )}
            <PointsField value={draft} onChange={setDraft} />
            <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Save agenda</Button><Button onClick={() => setDraft(null)}>Cancel</Button></FormActions>
          </Stack>
        </form>
      </Card>
    );
  }
  return (
    <Card title="Agenda" id="agenda" actions={<Button size="sm" icon={items.length ? "edit" : "plus"} onClick={() => open(agendaToLines(items))}>{items.length ? "Edit" : "Write an agenda"}</Button>}>
      {items.length === 0 ? <span className="ui-muted">No agenda yet. Type the points, or start from a template.</span> : (
        <Stack gap={3}>
          <ul className={styles.lines}>
            {items.map((item) => (
              <li key={item.id}>
                <Checkbox checked={item.done} disabled={api.busy} label={<><span className={item.done ? styles.done : undefined}>{item.text}</span>{item.minutes && <span className="ui-muted"> {item.minutes} min</span>}</>} onChange={async (event) => {
                  const result = await save(items.map((one) => (one.id === item.id ? { ...one, done: event.target.checked } : one)), items);
                  if (!result.ok) toast.error("That did not work", result.error);
                }} />
              </li>
            ))}
          </ul>
          {planned > 0 && <Row><span className="ui-muted">{planned} minutes planned{length !== null && planned > length ? `, ${planned - length} more than the meeting has` : ""}.</span></Row>}
        </Stack>
      )}
    </Card>
  );
}
