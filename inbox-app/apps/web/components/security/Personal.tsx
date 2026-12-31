"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, downloadFile, Field, FormActions, Input, Stack, useToast } from "@/components/ui";
import { useSensitive } from "./useSensitive";

export function ExportButton() {
  const sensitive = useSensitive();
  const toast = useToast();
  return (
    <>
      <Button variant="primary" icon="download" loading={sensitive.busy} onClick={async () => {
        const result = await sensitive.run<string>("/api/security/export", { text: true });
        if (result.ok) {
          downloadFile(`inbox-app-${new Date().toISOString().slice(0, 10)}.json`, result.data, "application/json");
          toast.success("Your file is saved", "It holds private mail details. Keep it somewhere safe.");
        } else if (!result.cancelled) toast.error("No file was made", result.error);
      }}>Make the file</Button>
      {sensitive.dialog}
    </>
  );
}

/** The last step of closing an account. */
export function CloseAccountForm({ email, days }: { email: string; days: number }) {
  const sensitive = useSensitive();
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await sensitive.run<{ next: string }>("/api/security/closure", { body: { confirm: String(new FormData(event.currentTarget).get("confirm") ?? "") }, refresh: false });
    if (result.ok) window.location.assign(result.data.next);
    else setError(result.cancelled ? null : result.error);
  }
  return (
    <>
    <form onSubmit={submit} noValidate>
      <Stack gap={4}>
        <Field label="Type your address to confirm" hint={email} error={error}><Input name="confirm" autoComplete="off" autoCapitalize="none" spellCheck={false} required style={{ maxWidth: 360 }} /></Field>
        <Checkbox label={`I know that everything stops now and is deleted after ${days} days`} checked={sure} onChange={(event) => setSure(event.target.checked)} />
        <Alert tone="info">Signing in again within {days} days cancels the closure.</Alert>
        <FormActions><Button type="submit" variant="danger" disabled={!sure} loading={sensitive.busy}>Close my account</Button></FormActions>
      </Stack>
    </form>
    {/* Outside the form: what is submitted in the dialog must not reach this one. */}
    {sensitive.dialog}
    </>
  );
}
