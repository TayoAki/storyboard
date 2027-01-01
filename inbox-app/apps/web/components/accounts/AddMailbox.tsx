"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, FormActions, Grid, Input, Select, Stack, useApi, useToast } from "@/components/ui";

export type OwnerCompany = { id: string; name: string };
/** Add a built-in test mailbox. Shown only where the server allows test mailboxes. */
export function AddSandboxMailbox({ suggestion, companies }: { suggestion: string; companies: OwnerCompany[] }) {
  const api = useApi();
  const toast = useToast();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const result = await api.run("/api/accounts", { body: { email: String(fields.get("email") ?? ""), companyId: fields.get("companyId") || null }, refresh: false });
    if (!result.ok) return;
    toast.success("Test mailbox added");
    // The new mailbox is now the one in use: load afresh, and go straight to its setup.
    window.location.assign("/onboarding");
  }
  return (
    <Card title="Test mailbox" description="A practice mailbox stored inside this app. Deliver test emails to it and watch your rules work. Nothing it sends leaves the app." fill>
      <form onSubmit={submit} noValidate>
        <Stack gap={3}>
          <Field label="Address for the test mailbox" hint="Any address: it only names the mailbox.">
            <Input name="email" type="email" defaultValue={suggestion} autoComplete="off" required />
          </Field>
          {companies.length > 1 && <Field label="Company" hint="Its plan pays for this mailbox."><Select name="companyId" options={companies.map(({ id, name }) => ({ value: id, label: name }))} /></Field>}
          <FormActions error={api.error}>
            <Button type="submit" icon="plus" loading={api.busy}>Add test mailbox</Button>
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}

/** Connect a real Gmail mailbox on Composio's hosted sign-in page. Shown only when a Composio API key is set. */
export function ConnectGmail() {
  const api = useApi();
  const [leaving, setLeaving] = useState(false);
  async function connect() {
    const result = await api.run<{ redirectUrl: string }>("/api/accounts/connect/composio", { refresh: false });
    if (!result.ok) return;
    setLeaving(true);
    window.location.assign(result.data.redirectUrl);
  }
  return (
    <Card title="Gmail, through Composio" description="Connect a real Gmail mailbox." fill>
      <Stack gap={3}>
        <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
          <li>You approve access on a Google screen that shows Composio’s name, not this app’s.</li>
          <li>Your email and the access to your mailbox pass through Composio, a separate company.</li>
          <li>This app never asks for or stores your mailbox password, and stores no email bodies for a connected mailbox.</li>
        </ul>
        <Alert tone="warn" title="Written from Composio’s documentation, not yet run against a real project">
          Expect rough edges the first time. You can remove the mailbox again from this screen.
        </Alert>
        <FormActions error={api.error}>
          <Button variant="primary" icon="external" loading={api.busy || leaving} onClick={connect}>Connect Gmail</Button>
        </FormActions>
      </Stack>
    </Card>
  );
}

export function AddMailbox({ sandbox, composio, suggestion, companies }: { sandbox: boolean; composio: boolean; suggestion: string; companies: OwnerCompany[] }) {
  if (!sandbox && !composio) {
    return (
      <Alert tone="warn" title="No way to add a mailbox is set up on this server">
        Set COMPOSIO_API_KEY to connect Gmail through Composio.
      </Alert>
    );
  }
  return (
    <Grid min={300}>
      {composio && <ConnectGmail />}
      {sandbox && <AddSandboxMailbox suggestion={suggestion} companies={companies} />}
    </Grid>
  );
}
