import { getDb } from "@app/db";
import { myPreferences } from "@/components/mail/server";
import { SetupNav } from "@/components/mail/MailNav";
import { ShortcutsForm } from "@/components/mail/ShortcutsForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mail shortcuts · Inbox app" };

export default async function ShortcutsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { shortcuts, shortcutsOn } = await myPreferences();
  return (
    <>
      <PageHeader eyebrow="Mail" title="Keyboard shortcuts" description="Choose your own keys for the mail screens. Nobody else in a shared mailbox gets them." />
      <SetupNav />
      <ShortcutsForm on={shortcutsOn} keys={shortcuts} />
    </>
  );
}
