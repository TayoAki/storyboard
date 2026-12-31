import { getDb, getReplySettings } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { SettingsForm } from "@/components/replies/SettingsForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ReplySettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const settings = await getReplySettings(getDb(), account.id);
  return (
    <>
      <PageHeader eyebrow="Replies" title="Reply tracking settings" description="When something counts as overdue, and who to leave out." actions={<HelpLink article="reply-tracking" />} />
      <SettingsForm overdueDays={settings.overdueDays} neverTrack={settings.neverTrack} />
    </>
  );
}
