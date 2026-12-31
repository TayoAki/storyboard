"use client";

import { ROLE_WORDS } from "@app/core";
import { useState } from "react";
import { Alert, Button, Card, CodeBlock, CopyButton, DateTime, Field, FormActions, Input, LinkButton, NumberInput, RadioGroup, Row, Stack, useApi } from "@/components/ui";

/** Make an invitation and show its link, once. */
export function InviteForm({ days }: { days: { min: number; max: number; default: number } }) {
  const api = useApi();
  const [role, setRole] = useState("member");
  const [made, setMade] = useState<{ link: string; expiresAt: string; email: string } | null>(null);

  if (made) {
    return (
      <Card title="The invitation is ready">
        <Stack gap={4}>
          <Alert tone="warn" title="Copy the link now">It is shown only this once. The app does not send it: pass it on yourself{made.email ? ` to ${made.email}` : ", only to the person it is for"}.</Alert>
          <CodeBlock data-testid="invite-link">{made.link}</CodeBlock>
          <Row><CopyButton text={made.link} label="Copy link" variant="primary" size="md" /></Row>
          <p className="ui-muted" style={{ margin: 0 }}>Works for one person, until <DateTime value={made.expiresAt} />.{made.email ? ` Only someone signed in as ${made.email} can use it.` : " Whoever opens it first can use it."}</p>
          <Row><LinkButton href="/team/invitations">All invitations</LinkButton><Button onClick={() => setMade(null)}>Invite someone else</Button></Row>
        </Stack>
      </Card>
    );
  }
  return (
    <Card>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const email = String(form.get("email") ?? "").trim();
        const result = await api.run<{ token: string; expiresAt: string }>("/api/team/invitations", { body: { role, email, note: String(form.get("note") ?? ""), days: Number(form.get("days")) } });
        if (result.ok) setMade({ link: `${window.location.origin}/invite/${result.data.token}`, expiresAt: result.data.expiresAt, email });
      }}>
        <Stack gap={5}>
          <RadioGroup label="What they may do" name="role" value={role} onChange={setRole} options={(["member", "viewer", "admin"] as const).map((key) => ({ value: key, label: ROLE_WORDS[key].label, hint: ROLE_WORDS[key].about }))} />
          <Field label="Their email address" optional hint="With an address, only someone signed in with it can use the link. That is the safer choice."><Input name="email" type="email" autoComplete="off" /></Field>
          <Field label="A note for them" optional><Input name="note" maxLength={300} /></Field>
          <Field label="Days the link works"><NumberInput name="days" defaultValue={days.default} min={days.min} max={days.max} /></Field>
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Make the link</Button><LinkButton href="/team/invitations">Cancel</LinkButton></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function AcceptInvitation({ token }: { token: string }) {
  const api = useApi();
  return (
    <Stack gap={3}>
      {api.error && <Alert tone="bad" title="You have not joined">{api.error}</Alert>}
      <Row>
        <Button variant="primary" loading={api.busy} onClick={async () => {
          const result = await api.run("/api/team/invitations/accept", { body: { token }, refresh: false });
          // A full load: the browser is now looking at another mailbox.
          if (result.ok) window.location.assign("/team");
        }}>Join</Button>
        <LinkButton href="/">Not now</LinkButton>
      </Row>
    </Stack>
  );
}
