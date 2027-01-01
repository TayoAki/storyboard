"use client";

import { useState } from "react";
import { Button, Card, CodeBlock, CopyButton, DateTime, FormActions, Grow, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";

type Link = { teamId: string; name: string; mailboxId: string; mailbox: string };
/** Connect one's own Slack account: by adding the app to a workspace, or with a code where it is there already. */
export function SlackConnect({ links, mailbox }: { links: Link[]; mailbox: { id: string; email: string } }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const send = <T,>(body: object, method: "POST" | "DELETE" = "POST", refresh = true) => api.run<T>("/api/slack-connect", { method, body, refresh });
  return (
    <>
      {links.map((link) => (
        <Card key={link.teamId}>
          <Row align="start" gap={3}>
            <Grow style={{ flexBasis: 240 }}><strong>{link.name}</strong><div className="ui-muted">Answers about {link.mailbox}</div></Grow>
            {link.mailboxId !== mailbox.id && <Button size="sm" disabled={api.busy} onClick={async () => { if ((await send({ action: "mailbox", teamId: link.teamId })).ok) toast.success(`It now answers about ${mailbox.email}`); }}>Use {mailbox.email}</Button>}
            <Button size="sm" variant="danger" disabled={api.busy} aria-label={`Disconnect ${link.name}`} onClick={async () => {
              if (!(await confirm({ title: `Disconnect ${link.name}?`, message: "The assistant stops answering you there. Your chats stay on the Chat screen.", confirmLabel: "Disconnect", danger: true }))) return;
              if ((await send({ teamId: link.teamId }, "DELETE")).ok) toast.success("Disconnected");
            }}>Disconnect</Button>
          </Row>
        </Card>
      ))}
      <Card title={links.length ? "Another workspace" : "Connect Slack"} description={`It will answer about ${mailbox.email}, and only to you.`}>
        <Stack gap={4}>
          <p style={{ margin: 0 }}>Press “Add to Slack” and allow it. If a colleague has added it to your workspace already and Slack does not let you do so again, get a code and send it to the app in Slack.</p>
          <FormActions error={api.error}>
            <Button variant="primary" iconEnd="external" loading={api.busy} onClick={async () => { const made = await send<{ url: string }>({ action: "add" }, "POST", false); if (made.ok) window.location.assign(made.data.url); }}>Add to Slack</Button>
            <Button disabled={api.busy} onClick={async () => { const made = await send<{ code: string; expiresAt: string }>({ action: "code" }, "POST", false); if (made.ok) setCode(made.data); }}>Get a code</Button>
          </FormActions>
          {code && (
            <Stack gap={2}>
              <p style={{ margin: 0 }}>Send this to the app in a private message in Slack. It works once, until <DateTime value={code.expiresAt} />. Show it to nobody: whoever sends it can ask about your mail.</p>
              <CodeBlock>{code.code}</CodeBlock>
              <Row><CopyButton text={code.code} label="Copy the code" /></Row>
            </Stack>
          )}
        </Stack>
      </Card>
    </>
  );
}
