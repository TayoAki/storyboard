"use client";

import { useState } from "react";
import { Alert, Button, CopyButton, LinkButton, Row, Stack, useApi, useToast } from "@/components/ui";

/** The one-time code and what to do with it. The code is known only right after it was made: the server keeps no copy. */
export function LinkSteps({ channelId, botName, code: first, canCallBack, linked }: { channelId: string; botName: string | null; code: string | null; canCallBack: boolean; linked: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [code, setCode] = useState(first);

  async function renew() {
    const result = await api.run<{ code: string }>(`/api/channels/${channelId}/link`, { body: { action: "new_code" } });
    if (result.ok) setCode(result.data.code);
    else toast.error("Could not make a code", result.error);
  }
  async function check() {
    const result = await api.run(`/api/channels/${channelId}/link`, { body: { action: "check" } });
    if (result.ok) toast.success("Looking for your code", "This page updates in a moment.");
    else toast.error("Could not look for it", result.error);
  }

  if (!code) {
    return (
      <Row>
        <Button variant={linked ? "secondary" : "primary"} icon="refresh" loading={api.busy} onClick={renew}>{linked ? "Link another chat" : "Get a code"}</Button>
      </Row>
    );
  }
  return (
    <Stack gap={4}>
      <div>
        <div className="ui-muted">Your one-time code. It works once, for 15 minutes.</div>
        <Row gap={3}>
          <strong style={{ fontSize: "var(--text-xl)", letterSpacing: "0.12em", fontFamily: "monospace" }} data-link-code>{code}</strong>
          <CopyButton text={code} label="Copy code" />
        </Row>
      </div>
      <ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
        <li>{botName ? <>Open your bot, <strong>@{botName}</strong>, in Telegram.</> : "Open your bot in Telegram."}</li>
        <li>Send it the code in a private chat. Nobody else should see it.</li>
        <li>{canCallBack ? "The channel’s page shows when it has arrived." : "Come back here and press “I have sent it”."}</li>
      </ol>
      <Row>
        {botName && <LinkButton href={`https://t.me/${botName}?start=${code}`} target="_blank" rel="noreferrer" variant="primary" iconEnd="external">Open the bot with the code</LinkButton>}
        {!canCallBack && <Button icon="check" loading={api.busy} onClick={check}>I have sent it</Button>}
        <Button variant="ghost" icon="refresh" disabled={api.busy} onClick={renew}>New code</Button>
      </Row>
      {linked && <Alert tone="info">Your present chat stays linked until the new one has sent this code.</Alert>}
    </Stack>
  );
}
