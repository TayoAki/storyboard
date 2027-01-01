import { getDb, listCalendarConnections, listChannels, listConnections, listMailboxes, listWebhooks } from "@app/db";
import Link from "next/link";
import { isConnectedMailbox, may } from "@app/core";
import { HelpLink } from "@/components/help/HelpLink";
import { RevokeButton } from "@/components/security/Actions";
import { SecurityHeader } from "@/components/security/Headers";
import { Alert, Badge, Card, DateTime, DescriptionList, EmptyState, LinkButton, Row, Section, Stack } from "@/components/ui";
import { currentMember, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections · Security · Inbox app" };
const KIND: Record<string, string> = { slack: "Slack", telegram: "Telegram" };

/** What is connected, what each side may do, and one button to end it. */
export default async function AppsPage() {
  const session = await currentSession();
  if (!session) return null;
  const db = getDb();
  const member = await currentMember();
  const [mailboxes, channels, calendars, servers, webhooks] = await Promise.all([listMailboxes(db, session.user.id), member ? listChannels(db, member.account.id) : [], member ? listCalendarConnections(db, member.account.id) : [], member ? listConnections(db, member.account.id) : [], member ? listWebhooks(db, member.account.id) : []]);
  const connected = mailboxes.filter((mailbox) => isConnectedMailbox(mailbox.provider) && mailbox.externalId && mailbox.status !== "disconnected");
  const mayChannels = member ? may(member.actor, "mailbox") : false;
  return (
    <>
      <SecurityHeader title="Connections" description="What this app can reach, and where it sends things. Ending a connection works at once." actions={<HelpLink article="connections-and-keys" />} />
      <Stack gap={6}>
        <Section title="Mailboxes this app can use" description="The connection runs through Composio, which holds the key to your mailbox. This app never sees your password.">
          <Stack gap={3}>
            {connected.length === 0 && <EmptyState compact icon="inbox" title="No outside mailbox is connected" description={mailboxes.some((mailbox) => mailbox.provider === "sandbox") ? "Your test mailbox lives inside this app and connects to nothing." : undefined} action={<LinkButton size="sm" href="/accounts">Mailboxes</LinkButton>} />}
            {connected.map((mailbox) => (
              <Card key={mailbox.id} title={<span style={{ overflowWrap: "anywhere" }}>{mailbox.email}</span>} actions={mailbox.role === "owner" ? <RevokeButton url={`/api/security/apps/${encodeURIComponent(`mailbox:${mailbox.id}`)}`} label="End access" title={`End access to ${mailbox.email}?`} message="The app stops reading and changing this mailbox for everyone who shares it. Its rules and records here stay, and you can connect it again." done="Access ended" /> : <Badge>Shared with you</Badge>}>
                <DescriptionList items={[
                  { term: "May do", detail: "Read, label, archive and mark mail, write drafts, and send what you or a rule you allowed asks for." },
                  { term: "Never does", detail: "Delete mail for good, or change your mail account’s settings." },
                  { term: "State", detail: mailbox.status === "active" ? "Working" : "Needs attention on the Mailboxes screen" },
                ]} />
              </Card>
            ))}
          </Stack>
        </Section>
        {member && (
          <Section title="Places it sends messages to" description={<>Channels of <span style={{ overflowWrap: "anywhere" }}>{member.account.email}</span>.</>}>
            <Stack gap={3}>
              {channels.length === 0 ? <EmptyState compact icon="link" title="No channel is connected" action={<LinkButton size="sm" href="/channels">Channels</LinkButton>} /> : channels.map((channel) => (
                <Card key={channel.id} title={channel.name} actions={mayChannels ? <RevokeButton url={`/api/security/apps/${encodeURIComponent(`channel:${channel.id}`)}`} label="Remove" title={`Remove ${channel.name}?`} message="Nothing is sent there any more, and the saved address is deleted." done="Channel removed" /> : undefined}>
                  <DescriptionList items={[
                    { term: "Kind", detail: KIND[channel.kind] ?? channel.kind },
                    { term: "Gets", detail: "The notices of the rules that use it: sender, subject and what the app did or wants to do." },
                    { term: "May do", detail: channel.receivesClicks && channel.linked ? "Approve and reject waiting actions, from the linked chat only." : "Nothing. It only receives." },
                    { term: "Last message", detail: channel.lastOkAt ? <DateTime value={channel.lastOkAt} /> : "None yet" },
                  ]} />
                </Card>
              ))}
              {channels.length > 0 && !mayChannels && <Alert tone="info">Only the owner and admins can remove a channel.</Alert>}
            </Stack>
          </Section>
        )}
        {member && calendars.length > 0 && (
          <Section title="Calendars it reads" description="Copies of outside calendars. The app never changes the originals.">
            <Stack gap={3}>
              {calendars.map((calendar) => (
                <Card key={calendar.id} title={calendar.label} actions={mayChannels ? <RevokeButton url={`/api/security/apps/${encodeURIComponent(`calendar:${calendar.id}`)}`} label="Disconnect" title={`Disconnect ${calendar.label}?`} message="The app deletes its key and its copies of these calendars. Times that were busy there become free on your booking page." done="Calendar disconnected" /> : undefined}>
                  <DescriptionList items={[{ term: "May do", detail: "Read events. Nothing else." }, { term: "Last read", detail: calendar.lastSyncedAt ? <DateTime value={calendar.lastSyncedAt} /> : "Not yet" }]} />
                </Card>
              ))}
            </Stack>
          </Section>
        )}
        {member && servers.length + webhooks.length > 0 && (
          <Section title="Tool servers and webhooks" description={<>Addresses outside that this mailbox talks to. Settings are under <Link href="/tools">Connected tools</Link>.</>}>
            <Stack gap={3}>
              {servers.map((server) => (
                <Card key={server.id} title={<span style={{ overflowWrap: "anywhere" }}>{server.name}</span>} actions={mayChannels ? <RevokeButton url={`/api/security/apps/${encodeURIComponent(`tool:${server.id}`)}`} label="Remove" title={`Remove ${server.name}?`} message="Its saved key and its tools are deleted here. If a rule still uses one of them, change that rule first." done="Tool server removed" /> : undefined}>
                  <DescriptionList items={[{ term: "Address", detail: <span style={{ overflowWrap: "anywhere" }}>{server.host}</span> }, { term: "Gets", detail: "Only what a person has read and approved, call by call." }, { term: "Tools allowed", detail: `${server.allowed} of ${server.tools}` }]} />
                </Card>
              ))}
              {webhooks.map((webhook) => (
                <Card key={webhook.id} title={<span style={{ overflowWrap: "anywhere" }}>{webhook.name}</span>} actions={mayChannels ? <RevokeButton url={`/api/security/apps/${encodeURIComponent(`webhook:${webhook.id}`)}`} label="Remove" title={`Remove ${webhook.name}?`} message="Nothing is sent there any more. Its signing key and the list of what was sent are deleted." done="Webhook removed" /> : undefined}>
                  <DescriptionList items={[{ term: "Address", detail: <span style={{ overflowWrap: "anywhere" }}>{webhook.host}</span> }, { term: "Gets", detail: "Which rule matched and what was done, by itself. No sender, subject or text." }, { term: "State", detail: webhook.status === "active" ? "On" : "Paused" }]} />
                </Card>
              ))}
            </Stack>
          </Section>
        )}
        <Section title="Other ways in"><Row><LinkButton href="/security/account/api-keys" icon="key">API keys</LinkButton><LinkButton href="/team" icon="users">People who share this mailbox</LinkButton><LinkButton href="/accounts/sessions" icon="lock">Signed-in devices</LinkButton></Row></Section>
      </Stack>
    </>
  );
}
