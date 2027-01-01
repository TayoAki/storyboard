"use client";

import type { RecordCalls } from "@app/core";
import { meetingHref } from "@app/core";
import type { RecordSettings } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Checkbox, FormActions, RadioGroup, Row, Stack, Switch, useApi, useConfirm, useToast, type ButtonProps } from "@/components/ui";
import { RecordDialog, type RecordMeeting } from "./RecordDialog";
import { CALLS_CHANGED } from "./RecordReminder";
import { useRecorder, type RecordedSource } from "./recorder";

/** Small buttons and forms around recorded meetings. */

export function RecordButton({ meeting, source, children, ...rest }: { meeting: RecordMeeting; source?: RecordedSource; children: React.ReactNode } & Omit<ButtonProps, "onClick">) {
  const [open, setOpen] = useState(false);
  const busy = useRecorder().phase !== "off";
  return <><Button icon={source === "file" ? "upload" : "record"} disabled={busy} title={busy ? "Finish the recording that is open first" : undefined} {...rest} onClick={() => setOpen(true)}>{children}</Button>{open && <RecordDialog meeting={meeting} source={source} onClose={() => setOpen(false)} />}</>;
}

/** The switch beside one coming call. */
export function OfferSwitch({ meetingRef, title, on }: { meetingRef: string; title: string; on: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [value, setValue] = useState(on);
  useEffect(() => setValue(on), [on]);
  return <Switch checked={value} disabled={api.busy} label={<span className="ui-sr-only">Remind me to record {title}</span>} onChange={async (event) => {
    const next = event.target.checked;
    setValue(next);
    const result = await api.run(`/api${meetingHref(meetingRef, "record")}`, { method: "PUT", body: { on: next } });
    if (result.ok) window.dispatchEvent(new Event(CALLS_CHANGED));
    else { setValue(!next); toast.error("That did not work", result.error); }
  }} />;
}

const CHOICES: { value: RecordCalls; label: string; hint?: string }[] = [
  { value: "all", label: "Every call with a video link" },
  { value: "outside", label: "Only calls with people outside my company" },
  { value: "organised", label: "Only calls I organise" },
  { value: "chosen", label: "Only the ones I turn on myself", hint: "Nothing is offered by itself." },
];
/** Setting up, and the same questions later under Settings. */
export function RecordSettingsForm({ initial, setup }: { initial: RecordSettings; setup?: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [form, setForm] = useState({ ...initial, calls: initial.calls ?? ("all" as RecordCalls) });
  const save = async (next: RecordSettings, said: string) => {
    if (!(await api.run("/api/meetings/record-settings", { method: "PUT", body: next })).ok) return;
    window.dispatchEvent(new Event(CALLS_CHANGED));
    toast.success(said);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(form, setup ? "Ready. You are reminded when a call starts." : "Settings saved"); }}>
      <Stack gap={4}>
        <RadioGroup label="Which calls should it offer to record?" name="record-calls" value={form.calls} onChange={(value) => setForm({ ...form, calls: value as RecordCalls })} options={CHOICES} />
        <Stack gap={2}>
          {!setup && <Checkbox checked={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.checked })} label="Write the summary and action items" hint="What was said goes to the connected AI as text. Without this you only get the transcript." />}
          <Checkbox checked={form.draft} disabled={!form.notes} onChange={(event) => setForm({ ...form, draft: event.target.checked })} label="Draft a follow-up email" hint="To the other people in the meeting. It is never sent by itself." />
          <Checkbox checked={form.email} disabled={!form.notes} onChange={(event) => setForm({ ...form, email: event.target.checked })} label="Email me the notes" />
        </Stack>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy}>{setup ? "Start" : "Save"}</Button>
          {!setup && initial.calls && <Button onClick={() => void save({ ...form, calls: null }, "Reminders are off")}>Turn reminders off</Button>}
        </FormActions>
      </Stack>
    </form>
  );
}

/** Asks the browser to show reminders while the app is in the background. Shown only while it has not been decided. */
export function AllowNotices() {
  const [ask, setAsk] = useState(false);
  useEffect(() => setAsk("Notification" in window && Notification.permission === "default"), []);
  return ask ? <div className="rec-foot"><Button size="sm" variant="ghost" icon="bell" onClick={() => void Notification.requestPermission().then(() => setAsk(false))}>Remind me outside this tab too</Button></div> : null;
}

export function RecordingActions({ id, title, text, again }: { id: string; title: string; text: string; /** The notes can be written once more. */ again: boolean }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  return (
    <Row gap={2}>
      {text && <Button size="sm" icon="copy" onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success("Transcript copied"))}>Copy transcript</Button>}
      {text && <Button size="sm" icon="download" onClick={() => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
        link.download = `${title.replace(/[^\p{L}\p{N} -]+/gu, "").trim().slice(0, 80) || "Meeting"}.txt`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1_000);
      }}>Download</Button>}
      {again && <Button size="sm" icon="refresh" loading={api.busy} onClick={async () => { const result = await api.run(`/api/meetings/recordings/${id}/notes`); if (!result.ok) toast.error("That did not work", result.error); }}>Write the notes again</Button>}
      <Button size="sm" variant="ghost" icon="trash" onClick={async () => {
        if (!(await confirm({ title: "Delete the notes?", message: "The summary and everything that was said are deleted for good. Decisions and action items stay with the meeting, and so do emails and drafts that were already made.", confirmLabel: "Delete", danger: true }))) return;
        const result = await api.run(`/api/meetings/recordings/${id}`, { method: "DELETE", refresh: false });
        if (!result.ok) return toast.error("That did not work", result.error);
        toast.success("Notes deleted");
        router.push("/meetings/recorded");
        router.refresh();
      }}>Delete notes</Button>
    </Row>
  );
}
