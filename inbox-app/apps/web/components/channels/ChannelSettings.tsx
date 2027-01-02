"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, Input, NumberInput, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";

export type ChannelView = { id: string; kind: "slack" | "telegram" | "push"; name: string; status: string; hint: string; hourlyCap: number; linked: boolean };

export function ChannelSettings({ channel }: { channel: ChannelView }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [name, setName] = useState(channel.name);
  const [cap, setCap] = useState(String(channel.hourlyCap));
  const [secret, setSecret] = useState("");
  const url = `/api/channels/${channel.id}`;
  const paused = channel.status === "paused";

  async function patch(body: Record<string, unknown>, done: string) {
    const result = await api.run(url, { method: "PATCH", body });
    if (result.ok) toast.success(done);
    return result.ok;
  }

  return (
    <Card title="Settings">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (await patch({ name, hourlyCap: Number(cap), ...(secret.trim() ? { secret } : {}) }, "Saved")) setSecret("");
        }}
      >
        <Stack gap={4}>
          <Field label="Name"><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></Field>
          <Field label="Most messages in an hour" hint="After that, everything else waits and arrives together in one message.">
            <NumberInput min={1} max={60} value={cap} onChange={(event) => setCap(event.target.value)} style={{ maxWidth: 160 }} />
          </Field>
          {channel.kind === "slack" && (
            <Field label="Replace the webhook address" optional hint={`Now using the one that ends in ${channel.hint}. Leave empty to keep it.`}>
              <Input type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="https://hooks.slack.com/services/…" />
            </Field>
          )}
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>Save</Button>
          </FormActions>
          <Row style={{ borderTop: "1px solid var(--line)", paddingTop: "var(--s-4)" }}>
            {channel.status !== "linking" && (
              <Button disabled={api.busy} onClick={() => patch({ paused: !paused }, paused ? "Sending again" : "Paused. New notifications wait here.")}>{paused ? "Resume" : "Pause"}</Button>
            )}
            <Button
              variant="danger" icon="trash" disabled={api.busy}
              onClick={async () => {
                if (!(await confirm({ title: `Remove “${channel.name}”?`, message: "Its address and its delivery log are deleted. Anything still waiting is not sent.", confirmLabel: "Remove", danger: true }))) return;
                const result = await api.run(url, { method: "DELETE", refresh: false });
                if (!result.ok) return void toast.error("Could not remove the channel", result.error);
                toast.success("Channel removed");
                router.push("/channels");
              }}
            >
              Remove channel
            </Button>
          </Row>
        </Stack>
      </form>
    </Card>
  );
}

export function TestButton({ channelId, disabled }: { channelId: string; disabled?: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button
      icon="send" loading={api.busy} disabled={disabled}
      onClick={async () => {
        const result = await api.run(`/api/channels/${channelId}/test`);
        if (result.ok) toast.success("Test on its way", "Whether it got through shows in the delivery log.");
        else toast.error("Could not send a test", result.error);
      }}
    >
      Send a test
    </Button>
  );
}
