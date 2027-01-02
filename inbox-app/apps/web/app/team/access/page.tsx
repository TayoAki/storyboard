import { accessReview, getDb } from "@app/db";
import Link from "next/link";
import { KIND_NAME } from "@/components/channels/status";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Badge, Card, DateTime, EmptyState, RelativeTime, Row, Section, SimpleTable, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Access · Team · Inbox app" };

const SCOPE: Record<string, string> = { read: "Read", "rules:write": "Change rules", "review:write": "Approve and reject" };

/** Every way into this mailbox besides a browser, and email that is still going to leave it, each with the person behind it. */
export default async function AccessPage() {
  const page = await teamPage();
  if (!page) return null;
  const { keys, chats, sends } = await accessReview(getDb(), page.account.id);
  return (
    <>
      <TeamHeader eyebrow="Team" title="Access" description="What reaches this mailbox without someone opening the app. All of it stops when the person behind it is removed." />
      <Stack gap={6}>
        <Section title="API keys" description="A key does what the person who made it may do at that moment, and never more.">
          {keys.length === 0 ? <EmptyState compact icon="key" title="No keys that work" /> : (
            <Card flush><SimpleTable caption="API keys" columns={[{ header: "Key" }, { header: "Made by" }, { header: "Can do now" }, { header: "Last used" }]} rows={keys.map((key) => ({ key: key.id, cells: [
              <span key="k"><Link href={`/developers/keys/${encodeURIComponent(key.id)}`}>{key.name}</Link> <code className="ui-muted">{key.prefix}…</code></span>, key.owner,
              <Row key="s" gap={1}>{key.scopes.map((scope) => (key.effective.includes(scope) ? <Badge key={scope} tone="info">{SCOPE[scope] ?? scope}</Badge> : <Badge key={scope}><s>{SCOPE[scope] ?? scope}</s>&nbsp;(their role does not allow it)</Badge>))}</Row>,
              key.lastUsedAt ? <RelativeTime key="u" value={key.lastUsedAt} /> : "Never",
            ] }))} /></Card>
          )}
        </Section>
        <Section title="Channels" description="Where notifications about this mailbox go. Approving from Telegram counts as the person whose chat it is.">
          {chats.length === 0 ? <EmptyState compact icon="bell" title="No channels" /> : (
            <Card flush><SimpleTable caption="Channels" columns={[{ header: "Channel" }, { header: "Kind" }, { header: "Whose chat" }, { header: "State" }]} rows={chats.map((chat) => ({ key: chat.id, cells: [<Link key="c" href={`/channels/${encodeURIComponent(chat.id)}`}>{chat.name}</Link>, KIND_NAME[chat.kind as keyof typeof KIND_NAME], chat.person ?? (chat.kind === "slack" ? "A Slack channel" : "Nobody yet"), chat.status === "active" ? "On" : chat.status === "paused" ? "Paused" : "Not linked yet"] }))} /></Card>
          )}
        </Section>
        <Section title="Email waiting to be sent" description="Scheduled by hand. If the person loses the right to send, it is cancelled and the draft stays.">
          {sends.length === 0 ? <EmptyState compact icon="send" title="Nothing is waiting" /> : (
            <Card flush><SimpleTable caption="Email waiting to be sent" columns={[{ header: "Subject" }, { header: "Scheduled by" }, { header: "Goes at" }]} rows={sends.map((send) => ({ key: send.id, cells: [<Link key="s" href="/mail/compose/outbox">{send.subject || "(no subject)"}</Link>, send.person ?? "The app", send.sendAfter ? <DateTime key="t" value={send.sendAfter} /> : "Now"] }))} /></Card>
          )}
        </Section>
      </Stack>
    </>
  );
}
