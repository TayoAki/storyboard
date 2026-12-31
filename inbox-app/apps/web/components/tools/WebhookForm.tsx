"use client";

import { checkOutboundUrl, WEBHOOK_EVENTS, WEBHOOK_EVENT_NAMES, type WebhookEvent } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Checkbox, CodeBlock, CopyButton, Field, FormActions, Input, LinkButton, Stack, useApi, useToast } from "@/components/ui";

type Props = { ports: number[]; webhook?: { id: string; name: string; url: string; events: WebhookEvent[] }; suggested?: { name: string; events: WebhookEvent[] }; disabled?: boolean };

/** The signing key, on the one occasion it can be seen. */
export function SecretOnce({ secret }: { secret: string }) {
  return (
    <Alert tone="warn" title="Copy the signing key now">
      <Stack gap={2}>
        <span>Your program uses it to check that a message really comes from here. It is not shown again.</span>
        <CodeBlock actions={<CopyButton text={secret} />}>{secret}</CodeBlock>
      </Stack>
    </Alert>
  );
}

/** Make or change a webhook. */
export function WebhookForm({ ports, webhook, suggested, disabled }: Props) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [name, setName] = useState(webhook?.name ?? suggested?.name ?? "");
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [events, setEvents] = useState<WebhookEvent[]>(webhook?.events ?? suggested?.events ?? ["email.matched"]);
  const [tried, setTried] = useState(false);
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);
  const address = checkOutboundUrl(url, { ports });

  if (made) return <Stack gap={4}><SecretOnce secret={made.secret} /><FormActions><Button variant="primary" iconEnd="arrow-right" onClick={() => router.push(`/tools/webhooks/${made.id}`)}>I have copied it</Button></FormActions></Stack>;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setTried(true);
        if (!name.trim() || !address.ok || events.length === 0) return;
        const result = await api.run<{ id: string; secret: string }>(webhook ? `/api/tools/webhooks/${webhook.id}` : "/api/tools/webhooks", { method: webhook ? "PATCH" : "POST", body: { name, url, events } });
        if (!result.ok) return;
        if (webhook) toast.success("The webhook is saved");
        else setMade(result.data);
      }}
    >
      <Card title={webhook ? "Settings" : undefined}>
        <Stack gap={5}>
          <Field label="Name" hint="For example the program that listens." error={tried && !name.trim() ? "Give it a name." : undefined}><Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></Field>
          <Field label="Address" hint="A public https address of your own. Private networks are never called." error={tried && !address.ok ? address.error : undefined}><Input type="url" autoComplete="off" spellCheck={false} placeholder="https://hooks.example.com/inbox" value={url} onChange={(event) => setUrl(event.target.value)} /></Field>
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>Tell it when</legend>
            <Stack gap={3}>
              {WEBHOOK_EVENT_NAMES.map((event) => <Checkbox key={event} label={WEBHOOK_EVENTS[event].label} hint={WEBHOOK_EVENTS[event].about} checked={events.includes(event)} onChange={(change) => setEvents((now) => (change.target.checked ? [...now, event] : now.filter((entry) => entry !== event)))} />)}
              {tried && events.length === 0 && <span role="alert" style={{ color: "var(--bad)" }}>Choose at least one.</span>}
            </Stack>
          </fieldset>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy} disabled={disabled}>{webhook ? "Save" : "Make the webhook"}</Button>
            {!webhook && <LinkButton href="/tools/webhooks">Cancel</LinkButton>}
          </FormActions>
        </Stack>
      </Card>
    </form>
  );
}
