"use client";

import type { PeopleNote } from "@app/db";
import { useState } from "react";
import { Button, Card, EmptyState, Field, FormActions, Row, Stack, Textarea, useConfirm } from "@/components/ui";
import { dayTime } from "./format";
import { useSave } from "./useSave";

/** Notes about a person, a company or a lead. Only people who use this mailbox see them; they never go into an email. */
export function Notes({ about, notes, tz }: { about: { type: "contact" | "company" | "lead"; id: string }; notes: PeopleNote[]; tz: string }) {
  const { save, busy, problem } = useSave();
  const confirm = useConfirm();
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  return (
    <Card title="Notes" description="Only for people who use this mailbox.">
      <Stack gap={4}>
        <form onSubmit={async (event) => { event.preventDefault(); if (await save("/api/people/notes", { body: { about, body: text } })) setText(""); }}>
          <Stack gap={2}>
            <Field label="New note"><Textarea rows={2} value={text} maxLength={5000} onChange={(event) => setText(event.target.value)} /></Field>
            <FormActions error={!editing ? problem?.message : null}><Button type="submit" size="sm" loading={busy && !editing} disabled={!text.trim()}>Add note</Button></FormActions>
          </Stack>
        </form>
        {notes.length === 0 ? <EmptyState compact icon="edit" title="No notes yet" /> : (
          <Stack gap={4} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {notes.map((note) => (
              <li key={note.id}>
                {editing?.id === note.id ? (
                  <form onSubmit={async (event) => { event.preventDefault(); if (await save(`/api/people/notes/${note.id}`, { method: "PATCH", body: { body: editing.body } })) setEditing(null); }}>
                    <Stack gap={2}>
                      <Textarea aria-label="Change the note" rows={3} value={editing.body} onChange={(event) => setEditing({ id: note.id, body: event.target.value })} />
                      <FormActions error={problem?.message}><Button type="submit" size="sm" variant="primary" loading={busy}>Save</Button><Button size="sm" onClick={() => setEditing(null)}>Cancel</Button></FormActions>
                    </Stack>
                  </form>
                ) : (
                  <>
                    <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{note.body}</div>
                    <Row gap={2} className="ui-muted">
                      <span>{[note.author, dayTime(note.createdAt, tz)].filter(Boolean).join(", ")}</span>
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ id: note.id, body: note.body })}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Delete this note?", confirmLabel: "Delete", danger: true })) await save(`/api/people/notes/${note.id}`, { method: "DELETE", toastErrors: true }); }}>Delete</Button>
                    </Row>
                  </>
                )}
              </li>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
