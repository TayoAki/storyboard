import { getAccountSettings, getDb, getNotifySettings, getReminderSettings, listChannels, listNotifications } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { NotificationList } from "@/components/notifications/NotificationList";
import { PreferencesForm } from "@/components/notifications/PreferencesForm";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Pagination, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 25;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const page = Math.min(1000, Math.max(1, Math.floor(Number((await searchParams).page)) || 1));
  const [settings, channels, { timezone }, reminders, history] = await Promise.all([
    getNotifySettings(db, account.id), listChannels(db, account.id), getAccountSettings(db, account.id), getReminderSettings(db, account.id),
    listNotifications(db, account.id, { limit: PAGE, offset: (page - 1) * PAGE }),
  ]);
  const pages = Math.max(1, Math.ceil(history.total / PAGE));
  const reminderChannel = channels.find((channel) => channel.id === reminders.channelId);

  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Notifications" description="What this app tells you about, and when. Messages carry the sender, the subject and the reason, never the text of an email you received." actions={<><HelpLink article="notifications" /><LinkButton href="/channels" icon="link">Channels</LinkButton></>} />
      <Stack gap={6}>
        {channels.length === 0 && <Alert tone="info" title="There is nowhere to send them yet" actions={<><LinkButton size="sm" variant="primary" href="/phone">Use this device</LinkButton><LinkButton size="sm" href="/channels/new">Add a channel</LinkButton></>}>Turn on your phone or computer, or connect Slack or Telegram.</Alert>}
        <PreferencesForm settings={settings} channels={channels.map(({ id, name }) => ({ id, name }))} timezone={timezone} />
        <Card title="Also set elsewhere">
          <ul style={{ margin: 0, paddingLeft: "var(--s-4)", display: "grid", gap: "var(--s-2)" }}>
            <li><Link href="/channels">Emails a rule picks out</Link>: open a channel and switch on the rules that should notify you there.</li>
            <li><Link href="/replies/reminders">Conversations that have waited too long</Link>: {!reminders.enabled ? "off" : reminderChannel ? `sent to ${reminderChannel.name}` : "shown in the lists only"}.</li>
          </ul>
        </Card>
        <Section title="History" description="Everything there was to tell you, newest first, and what became of it.">
          {history.items.length === 0 ? (
            <Card><EmptyState compact icon="bell" title="Nothing yet" description="Notifications show up here as they are sent or held." /></Card>
          ) : (
            <Stack gap={3}>
              <NotificationList items={history.items} />
              {pages > 1 && <Pagination page={page} pageCount={pages} hrefFor={(to) => `/notifications?page=${to}`} summary={`${history.total} notifications`} />}
            </Stack>
          )}
        </Section>
      </Stack>
    </>
  );
}
