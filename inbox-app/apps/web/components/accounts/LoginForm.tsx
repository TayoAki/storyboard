"use client";

import { useState, type FormEvent } from "react";
import { Alert, apiRequest, Button, Field, FormActions, Input, Stack } from "@/components/ui";

/** Development sign-in: an address and nothing else. Rendered only where the server allows it. */
export function DevLoginForm({ next, suggestion }: { next: string; suggestion: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    if (!email) return setError("Enter an email address.");
    setBusy(true);
    setError(null);
    const result = await apiRequest<{ next: string }>("/api/auth/dev", { body: { email, next } });
    if (result.ok) window.location.assign(result.data.next);
    else {
      setBusy(false);
      setError(result.error);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap={4}>
        <Alert tone="warn" title="Development sign-in">
          No password is asked for. Anyone who can open this page can sign in as any address, so this is switched off in production.
        </Alert>
        <Field label="Email address" hint={suggestion ? `The seeded account is ${suggestion}. A new address creates a new person.` : "A new address creates a new person."}>
          <Input name="email" type="email" autoComplete="username" defaultValue={suggestion ?? ""} data-autofocus required />
        </Field>
        <FormActions error={error}>
          <Button type="submit" variant="primary" loading={busy} block>
            Sign in
          </Button>
        </FormActions>
      </Stack>
    </form>
  );
}

/** Leaves for the provider's consent screen. A full navigation, because the address answers with a redirect to another site. */
export function ProviderButton({ href, children }: { href: string; children: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button variant="primary" block loading={busy} onClick={() => { setBusy(true); window.location.assign(href); }}>
      {children}
    </Button>
  );
}
