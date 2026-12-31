"use client";

import { checkStatusLabels, type StatusLabelNames } from "@app/core";
import { useState } from "react";
import { Alert, Button, Card, Field, FormActions, Input, Stack, useApi, useConfirm, useToast } from "@/components/ui";

const FIELDS: { key: keyof StatusLabelNames; label: string; hint: string }[] = [
  { key: "needsReply", label: "When you owe a reply", hint: "Also used when the app could not tell, to be safe." },
  { key: "waiting", label: "When you wait for theirs", hint: "You wrote last." },
  { key: "done", label: "When it is finished", hint: "Answered, or you marked it done." },
];

export function LabelsForm({ enabled, names, total, left }: { enabled: boolean; names: StatusLabelNames; total: number; left: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [next, setNext] = useState(names);
  const [tried, setTried] = useState(false);
  const issues = tried ? checkStatusLabels(next) : {};

  async function clear(ask: boolean) {
    if (ask && !(await confirm({ title: "Remove all status labels?", message: `The ${total} label${total === 1 ? "" : "s"} this app added will be taken off your mail, and the feature is turned off. Labels you put there yourself stay.`, confirmLabel: "Remove and turn off" }))) return;
    const result = await api.run("/api/replies/labels", { method: "DELETE" });
    if (result.ok) toast.success("Turned off", total > 0 ? "The labels are being removed." : undefined);
    else toast.error("Could not turn it off", result.error);
  }

  return (
    <Stack gap={5}>
      {left > 0 && (
        <Alert tone="warn" title={`${left} label${left === 1 ? " is" : "s are"} still in your mailbox`} actions={<Button size="sm" loading={api.busy} onClick={() => clear(false)}>Try again</Button>}>
          The mailbox did not let the app take {left === 1 ? "it" : "them"} off.
        </Alert>
      )}
      <form onSubmit={async (event) => {
        event.preventDefault();
        setTried(true);
        if (Object.keys(checkStatusLabels(next)).length > 0) return;
        const result = await api.run("/api/replies/labels", { method: "PUT", body: next });
        if (result.ok) toast.success(enabled ? "Names saved" : "Labels are on", "Your open conversations are being labelled.");
      }}>
        <Card title="Label names">
          <Stack gap={4}>
            {FIELDS.map((field) => (
              <Field key={field.key} label={field.label} hint={field.hint} error={issues[field.key]}>
                <Input value={next[field.key]} maxLength={60} onChange={(event) => setNext((now) => ({ ...now, [field.key]: event.target.value }))} />
              </Field>
            ))}
            <FormActions error={api.error}>
              <Button type="submit" variant="primary" loading={api.busy}>{enabled ? "Save names" : "Turn on"}</Button>
              {enabled && <Button variant="danger" icon="trash" disabled={api.busy} onClick={() => clear(true)}>Remove all and turn off</Button>}
            </FormActions>
          </Stack>
        </Card>
      </form>
    </Stack>
  );
}
