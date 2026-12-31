"use client";

import { MEETING_LIMITS, meetingHref } from "@app/core";
import type { MeetingNote } from "@app/db";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, Button, Card, Field, FormActions, RelativeTime, Row, Stack, Textarea, useApi, useToast } from "@/components/ui";
import styles from "./meetings.module.css";

/**
 * Text that was typed but not saved survives a reload or a wrong click: it is
 * kept in this browser tab until it is saved or thrown away.
 */
function useKeptText(key: string, start: string) {
  const [text, setText] = useState(start);
  const [found, setFound] = useState(false);
  useEffect(() => {
    try {
      const kept = sessionStorage.getItem(key);
      if (kept && kept !== start) { setText(kept); setFound(true); }
    } catch { /* storage is off: nothing is kept */ }
    // Only when it opens: later changes of `start` must not replace what is being typed.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const store = (next: string | null) => {
    try {
      if (next === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, next);
    } catch { /* as above */ }
  };
  useEffect(() => {
    if (text === start || !text.trim()) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [text, start]);
  return { text, found, change: (next: string) => { setText(next); store(next === start || !next.trim() ? null : next); }, clear: (next: string) => { setText(next); setFound(false); store(null); } };
}

export function AddNote({ meetingRef }: { meetingRef: string }) {
  const api = useApi();
  const toast = useToast();
  const kept = useKeptText(`meeting-note:${meetingRef}`, "");
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(`/api${meetingHref(meetingRef, "notes")}`, { body: { body: kept.text } });
      if (!result.ok) return;
      kept.clear("");
      toast.success("Note saved");
    }}>
      <Stack gap={3}>
        <Field label="New note" hint={kept.found ? "This is what you typed here before and did not save." : undefined}><Textarea rows={5} value={kept.text} maxLength={MEETING_LIMITS.note} onChange={(event) => kept.change(event.target.value)} /></Field>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy} disabled={!kept.text.trim()}>Save note</Button></FormActions>
      </Stack>
    </form>
  );
}

export function EditNote({ note, onDone }: { note: Pick<MeetingNote, "id" | "body" | "version">; onDone?: () => void }) {
  const api = useApi();
  const toast = useToast();
  const kept = useKeptText(`meeting-note:${note.id}`, note.body);
  // The version that was opened. Reloading page data in the background must not make an old text look new.
  const [version] = useState(note.version);
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const result = await api.run(`/api/meetings/notes/${note.id}`, { method: "PUT", body: { body: kept.text, version } });
      if (!result.ok) return;
      kept.clear(kept.text);
      toast.success("Note saved");
      onDone?.();
    }}>
      <Stack gap={3}>
        <Field label="Note"><Textarea rows={10} value={kept.text} maxLength={MEETING_LIMITS.note} onChange={(event) => kept.change(event.target.value)} /></Field>
        {note.version !== version && <Alert tone="warn">This note was changed since you opened it. Saving will be refused, so nothing gets lost: copy your text and load the page again.</Alert>}
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={!kept.text.trim()}>Save</Button>
          {onDone && <Button onClick={() => { kept.clear(note.body); onDone(); }}>Cancel</Button>}
        </FormActions>
      </Stack>
    </form>
  );
}

export function TakeNoteAway({ id }: { id: string }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button size="sm" variant="ghost" icon="trash" loading={api.busy} onClick={async () => {
      const result = await api.run(`/api/meetings/notes/${id}`, { method: "DELETE" });
      if (!result.ok) return toast.error("That did not work", result.error);
      toast({ title: "Note taken away", action: { label: "Undo", onClick: () => { void api.run(`/api/meetings/notes/${id}`, { method: "POST" }); } } });
    }}>Take away</Button>
  );
}
export function BringNoteBack({ id }: { id: string }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="undo" loading={api.busy} onClick={async () => { const result = await api.run(`/api/meetings/notes/${id}`, { method: "POST" }); if (result.ok) toast.success("The note is back"); else toast.error("That did not work", result.error); }}>Bring back</Button>;
}
export function UseVersion({ id, body, version }: { id: string; body: string; version: number }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="undo" loading={api.busy} onClick={async () => { const result = await api.run(`/api/meetings/notes/${id}`, { method: "PUT", body: { body, version } }); if (result.ok) toast.success("Saved as the newest version"); else toast.error("That did not work", result.error); }}>Use this text again</Button>;
}

function Note({ note }: { note: MeetingNote }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <EditNote note={note} onDone={() => setEditing(false)} />;
  return (
    <Stack gap={2}>
      <div className={styles.text}>{note.body}</div>
      <Row>
        <span className="ui-muted">{note.author && `${note.author}, `}<RelativeTime value={note.updatedAt} /></span>
        <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(true)}>Edit</Button>
        {note.version > 1 && <Link href={`/meetings/notes/${note.id}`}>{note.version - 1} earlier {note.version === 2 ? "version" : "versions"}</Link>}
        <TakeNoteAway id={note.id} />
      </Row>
    </Stack>
  );
}

export function NotesCard({ meetingRef, notes }: { meetingRef: string; notes: MeetingNote[] }) {
  return (
    <Card title="Notes" id="notes">
      <Stack gap={5}>
        {notes.length > 0 && <ul className={styles.lines}>{notes.map((note) => <li key={note.id}><Note note={note} /></li>)}</ul>}
        <AddNote meetingRef={meetingRef} />
      </Stack>
    </Card>
  );
}
