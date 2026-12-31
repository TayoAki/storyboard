import { getDb, getReminderSettings, listChannels } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { RemindersForm } from "@/components/replies/RemindersForm";
import { Alert, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RemindersPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [settings, channels] = await Promise.all([getReminderSettings(db, account.id), listChannels(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Replies" title="Reminders" description="Bring a conversation back to your attention when nobody has answered for a while." actions={<HelpLink article="reminders" />} />
      <Stack gap={5}>
        <RemindersForm settings={settings} channels={channels.map(({ id, name }) => ({ id, name }))} />
        {channels.length === 0 && <Alert tone="info" actions={<LinkButton size="sm" href="/channels/new">Add a channel</LinkButton>}>To be told in Slack or Telegram as well, connect one first.</Alert>}
      </Stack>
    </>
  );
}
