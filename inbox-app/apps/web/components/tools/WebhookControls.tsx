"use client";

import type { Webhook } from "@app/db";
import { useState, type ReactNode } from "react";
import { Button, Card, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { RemoveButton } from "./StepControls";
import { SecretOnce } from "./WebhookForm";

type View = Pick<Webhook, "id" | "name" | "status" | "sample" | "secretHint">;

export function TestWebhook({ webhook }: { webhook: View }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="send" loading={api.busy} disabled={webhook.sample} onClick={async () => {
    const result = await api.run(`/api/tools/webhooks/${webhook.id}/test`);
    if (result.ok) toast.success("A test is on its way", "It shows up in the delivery log.");
    else toast.error("No test was sent", result.error);
  }}>Send a test</Button>;
}

export function PauseWebhook({ webhook }: { webhook: View }) {
  const api = useApi();
  const toast = useToast();
  const paused = webhook.status === "paused";
  return <Button size="sm" loading={api.busy} disabled={webhook.sample} onClick={async () => {
    const result = await api.run(`/api/tools/webhooks/${webhook.id}`, { method: "PATCH", body: { paused: !paused } });
    if (result.ok) toast.success(paused ? "It is on again" : "Paused", paused ? "What waited less than a day is sent now." : "What happens in the meantime is kept for a day.");
    else toast.error("That was not saved", result.error);
  }}>{paused ? "Resume" : "Pause"}</Button>;
}

export function WebhookKey({ webhook, bothUntil }: { webhook: View; bothUntil: ReactNode }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <Card title="Signing key" description={`The one in use ends in ${webhook.secretHint}.`}>
      <Stack gap={3}>
        {bothUntil}
        {secret && <SecretOnce secret={secret} />}
        <Row gap={2}>
          <Button size="sm" loading={api.busy} disabled={webhook.sample} onClick={async () => {
            if (!(await confirm({ title: "Make a new signing key?", message: "For one day, messages are signed with both keys, so you have time to change your program.", confirmLabel: "Make a new key" }))) return;
            const result = await api.run<{ secret: string }>(`/api/tools/webhooks/${webhook.id}/secret`);
            if (result.ok) setSecret(result.data.secret);
            else toast.error("No new key was made", result.error);
          }}>Make a new key</Button>
          <RemoveButton url={`/api/tools/webhooks/${webhook.id}`} name={webhook.name} message="Nothing more is sent to it, and its delivery log is deleted." back="/tools/webhooks" />
        </Row>
      </Stack>
    </Card>
  );
}

export function ResendButton({ deliveryId, disabled }: { deliveryId: string; disabled: boolean }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="refresh" loading={api.busy} disabled={disabled} onClick={async () => {
    const result = await api.run(`/api/tools/webhooks/deliveries/${deliveryId}/resend`);
    if (result.ok) toast.success("Sending it again", "With the same id, so your program can tell.");
    else toast.error("It was not sent", result.error);
  }}>Send again</Button>;
}
