"use client";

import type { TeamsLink } from "@app/db";
import { Alert, Card, RadioGroup, Stack, Switch, useApi, useToast } from "@/components/ui";

/** One Teams sign-in: whether the assistant answers there, and to what. */
export function TeamsConnect({ link, mailbox }: { link: TeamsLink; mailbox: string }) {
  const api = useApi();
  const toast = useToast();
  const on = link.talk?.live ?? false;
  const save = async (change: object, done: string, more?: string) => {
    const result = await api.run("/api/teams-connect", { body: { connectionId: link.connectionId, ...change } });
    if (result.ok) toast.success(done, more);
    else toast.error("That was not saved", result.error);
  };
  return (
    <Card title={link.name} description={`It answers about ${mailbox}, and only to you.`}>
      <Stack gap={4}>
        {link.connectionError && <Alert tone="bad" title="Teams is not working">{link.connectionError}</Alert>}
        <Switch label="Answer me in Teams" hint={link.mine ? "In the chat with yourself: at the top of your chats, with your own name and “(You)”." : "Only the person who signed in to this Teams account can switch this on. Connect your own below."} checked={on} disabled={!link.mine || api.busy}
          onChange={(event) => void save({ on: event.target.checked }, event.target.checked ? "Switched on" : "Switched off", event.target.checked ? "It says hello in Teams in a moment." : undefined)} />
        {on && link.talk!.error && <Alert tone="warn" title="The last try did not work">{link.talk!.error} It tries again by itself.</Alert>}
        {on && (
          <RadioGroup label="What is it for?" name={`every-${link.connectionId}`} value={link.talk!.every ? "every" : "word"} onChange={(value) => void save({ every: value === "every" }, "Saved")} options={[
            { value: "word", label: "Only what starts with “Inbox”", hint: "And what you write within ten minutes of talking with it. Your other notes are left alone, and not kept." },
            { value: "every", label: "Everything I write there", hint: "For those who do not keep notes in that chat." },
          ]} />
        )}
        {on && <p className="ui-muted" style={{ margin: 0 }}>{link.talk!.pushed ? "Microsoft tells the app as soon as you write, so it answers within moments." : "The app looks every five minutes, and every few seconds while you are talking. So the first answer can take a few minutes."}</p>}
      </Stack>
    </Card>
  );
}
