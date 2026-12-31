"use client";

import { useState, type FormEvent } from "react";
import { apiRequest, Button, Field, Input, Row, Stack } from "@/components/ui";

/** The second step of signing in. */
export function VerifyForm({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await apiRequest<{ next: string; recoveryLeft: number | null }>("/api/security/verify", { body: { code: String(new FormData(event.currentTarget).get("code") ?? ""), next } });
    if (result.ok) return window.location.assign(result.data.next);
    setBusy(false);
    setError(result.error);
  }
  async function startOver() {
    await apiRequest("/api/security/verify", { method: "DELETE" });
    window.location.assign("/login");
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap={4}>
        <Field key={recovery ? "recovery" : "code"} label={recovery ? "Recovery code" : "Code from your authenticator app"} hint={recovery ? "One of the codes you saved when you set this up. Each works once." : "Six digits. They change every 30 seconds."} error={error}>
          {recovery
            ? <Input name="code" autoComplete="off" autoCapitalize="none" spellCheck={false} data-autofocus autoFocus required />
            : <Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} data-autofocus autoFocus required />}
        </Field>
        <Button type="submit" variant="primary" loading={busy} block>Continue</Button>
        <Row justify="between">
          <Button variant="ghost" size="sm" onClick={() => { setRecovery(!recovery); setError(null); }}>{recovery ? "Use a code from the app" : "Use a recovery code"}</Button>
          <Button variant="ghost" size="sm" onClick={startOver}>Use another account</Button>
        </Row>
      </Stack>
    </form>
  );
}
