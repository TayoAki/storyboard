"use client";

import { useState, type FormEvent } from "react";
import { Button, Card, Checkbox, Field, FormActions, Input, LinkButton, Stack, Textarea, useConfirm } from "@/components/ui";
import { useSave } from "./useSave";

type Values = { name: string; body: string; forNew: boolean; forReplies: boolean };

/** Make or change a signature. Plain text, because emails are written as plain text here. */
export function SignatureForm({ id, start }: { id?: string; start: Values }) {
  const [values, setValues] = useState(start);
  const confirm = useConfirm();
  const { save, busy, problem } = useSave();
  const url = id ? `/api/mail/signatures/${encodeURIComponent(id)}` : "/api/mail/signatures";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(url, { method: id ? "PUT" : "POST", body: values }, { done: id ? "Signature saved" : "Signature added", go: "/mail/signatures" });
  };
  const remove = async () => {
    if (await confirm({ title: `Delete “${start.name}”?`, message: "Emails and drafts that have it already keep it.", confirmLabel: "Delete", danger: true })) void save(url, { method: "DELETE" }, { done: "Signature deleted", go: "/mail/signatures" });
  };
  return (
    <Card>
      <form onSubmit={submit}>
        <Stack gap={4}>
          <Field label="Name" required hint="Only you see this."><Input value={values.name} required maxLength={60} onChange={(event) => setValues({ ...values, name: event.target.value })} /></Field>
          <Field label="Text" required hint="Plain text. It goes under your email after a line with two dashes, which lets other mail programs recognise it."><Textarea rows={6} value={values.body} required maxLength={2000} onChange={(event) => setValues({ ...values, body: event.target.value })} /></Field>
          <Checkbox label="Put it under new emails" hint="Only one signature can have this; it moves here." checked={values.forNew} onChange={(event) => setValues({ ...values, forNew: event.target.checked })} />
          <Checkbox label="Put it under replies and forwards" checked={values.forReplies} onChange={(event) => setValues({ ...values, forReplies: event.target.checked })} />
          <p className="ui-muted" style={{ margin: 0 }}>Signatures go under what you write yourself on the writing screen. Replies made by rules use their own text.</p>
          <FormActions error={problem}>
            <Button type="submit" variant="primary" loading={busy}>{id ? "Save" : "Add the signature"}</Button>
            <LinkButton href="/mail/signatures">Cancel</LinkButton>
            {id && <Button variant="danger" icon="trash" disabled={busy} onClick={() => void remove()}>Delete</Button>}
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
