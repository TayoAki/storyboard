"use client";

import { parseBotToken, parseSlackWebhook } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Field, FormActions, Input, LinkButton, SegmentedControl, Stack, useApi } from "@/components/ui";
import { LinkSteps } from "./LinkSteps";

type Kind = "slack" | "telegram";
const HELP: Record<Kind, { label: string; placeholder: string; steps: string[] }> = {
  slack: {
    label: "Webhook address", placeholder: "https://hooks.slack.com/services/…",
    steps: ["In Slack, open the page for building apps and create an app for your workspace.", "Turn on “Incoming Webhooks”, add one, and choose the channel or person it posts to. A private message to yourself works well.", "Copy the webhook address and paste it below."],
  },
  telegram: {
    label: "Bot token", placeholder: "123456789:AAF…",
    steps: ["In Telegram, write to @BotFather and send /newbot. Give the bot a name.", "Copy the token BotFather answers with and paste it below.", "Next, you will send the bot a code, so that it writes only to you."],
  },
};

export function NewChannelForm({ canCallBack, ready }: { canCallBack: boolean; ready: boolean }) {
  const api = useApi();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("slack");
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [tried, setTried] = useState(false);
  const [made, setMade] = useState<{ id: string; code: string } | null>(null);
  const help = HELP[kind];
  const checked = kind === "slack" ? parseSlackWebhook(secret) : parseBotToken(secret);

  if (made) {
    return (
      <Card title="Link your chat" description="The token is saved. Now show the bot who you are.">
        <Stack gap={5}>
          <LinkSteps channelId={made.id} botName={null} code={made.code} canCallBack={canCallBack} linked={false} />
          <FormActions><Button variant="primary" iconEnd="arrow-right" onClick={() => router.push(`/channels/${made.id}`)}>Go to the channel</Button></FormActions>
        </Stack>
      </Card>
    );
  }
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setTried(true);
        if (!name.trim() || !checked.ok) return;
        const result = await api.run<{ id: string; code?: string }>("/api/channels", { body: { kind, name, secret } });
        if (!result.ok) return;
        setSecret("");
        if (result.data.code) setMade({ id: result.data.id, code: result.data.code });
        else router.push(`/channels/${result.data.id}`);
      }}
    >
      <Card>
        <Stack gap={5}>
          <SegmentedControl label="Where to send" value={kind} onChange={(next) => { setKind(next as Kind); setSecret(""); setTried(false); }} options={[{ value: "slack", label: "Slack" }, { value: "telegram", label: "Telegram" }]} />
          <Alert tone="info" title={kind === "slack" ? "Slack messages link to this app" : "Telegram can take your answer"}>
            {kind === "slack"
              ? "This kind of Slack connection can only post. To approve or reject something, you follow the link to the review page."
              : canCallBack ? "Messages about things waiting for approval have Approve and Reject buttons." : "Approve and Reject buttons need this app to have a public https address (APP_URL), which it does not have now. Messages arrive without buttons."}
          </Alert>
          <ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>{help.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          <Field label="Name" hint="For example “My phone” or “#inbox”." error={tried && !name.trim() ? "Give the channel a name." : undefined}>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
          </Field>
          <Field label={help.label} hint="Stored encrypted. It is never shown again, and is left out of exports." error={tried && !checked.ok ? checked.error : undefined}>
            <Input type="password" autoComplete="off" spellCheck={false} value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={help.placeholder} />
          </Field>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy} disabled={!ready}>Connect</Button>
            <LinkButton href="/channels">Cancel</LinkButton>
          </FormActions>
        </Stack>
      </Card>
    </form>
  );
}
