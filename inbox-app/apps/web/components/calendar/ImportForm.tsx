"use client";

import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Field, FormActions, Input, Select, SimpleTable, Stack, useApi, useToast } from "@/components/ui";

type Preview = { name: string; total: number; skipped: { title: string; reason: string }[]; skippedTotal: number; warnings: string[]; sample: { title: string; when: string; repeats: string | null; people: number }[] };
const MAX = 2_000_000;

/** Choose an .ics file, see what is in it, then add it. */
export function ImportForm({ calendars }: { calendars: { id: string; name: string }[] }) {
  const api = useApi();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [calendarId, setCalendarId] = useState(calendars[0]?.id ?? "");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const clear = () => { setFile(null); setPreview(null); if (input.current) input.current.value = ""; };

  const read = async (chosen: File | undefined) => {
    setPreview(null); setFile(null); setProblem(null);
    if (!chosen) return;
    if (chosen.size > MAX) return setProblem("The file is too large. Files up to 2 MB can be read.");
    const next = { name: chosen.name, text: await chosen.text() };
    const result = await api.run<Preview>("/api/calendar/import", { body: { text: next.text, fileName: next.name, preview: true }, refresh: false });
    if (result.ok) { setFile(next); setPreview(result.data); }
  };
  const add = async () => {
    const result = await api.run<{ added: number; alreadyThere: number }>("/api/calendar/import", { body: { ...file, fileName: file!.name, calendarId, preview: false } });
    if (!result.ok) return;
    toast.success(`${result.data.added} ${result.data.added === 1 ? "event" : "events"} added`, result.data.alreadyThere ? `${result.data.alreadyThere} were already there.` : undefined);
    clear();
  };

  return (
    <Stack gap={5}>
      <Card>
        <Stack gap={4}>
          <Field label="Calendar file (.ics)" hint="Most calendar programs can export one. Up to 2 MB. Nothing is added until you have seen what is in it." error={problem ?? undefined}>
            <Input ref={input} type="file" accept=".ics,text/calendar" onChange={(event) => read(event.target.files?.[0])} />
          </Field>
          {api.error && <Alert tone="bad" title="This file was not read">{api.error}</Alert>}
        </Stack>
      </Card>
      {preview && file && (
        <Card title={preview.name || file.name} actions={<Badge tone="info">{preview.total} {preview.total === 1 ? "event" : "events"}</Badge>} footer={
          <FormActions><Button variant="primary" loading={api.busy} disabled={preview.total === 0} onClick={add}>Add {preview.total} {preview.total === 1 ? "event" : "events"}</Button><Button onClick={clear}>Choose another file</Button></FormActions>
        }>
          <Stack gap={4}>
            {preview.warnings.map((warning) => <Alert key={warning} tone="warn">{warning}</Alert>)}
            {preview.skippedTotal > 0 && (
              <Alert tone="warn" title={`${preview.skippedTotal} will be left out`}>
                <ul style={{ margin: 0, paddingLeft: "1.2em" }}>{preview.skipped.slice(0, 8).map((entry, index) => <li key={index}>{entry.title}: {entry.reason}</li>)}</ul>
              </Alert>
            )}
            {calendars.length > 1 && <Field label="Add to"><Select value={calendarId} onChange={(event) => setCalendarId(event.target.value)} options={calendars.map((calendar) => ({ value: calendar.id, label: calendar.name }))} /></Field>}
            <SimpleTable caption="Events in the file" columns={[{ header: "Event" }, { header: "When" }, { header: "People", align: "right" }]}
              rows={preview.sample.map((event, index) => ({ key: String(index), cells: [event.title, <>{event.when}{event.repeats && <div className="ui-muted">{event.repeats}</div>}</>, event.people || ""] }))} empty="No events that can be added." />
            {preview.total > preview.sample.length && <span className="ui-muted">The first {preview.sample.length} are shown.</span>}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
