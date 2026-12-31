import { getDb, listPictureSenders, TRANSLATE_LANGUAGES } from "@app/db";
import { myPreferences } from "@/components/mail/server";
import { SetupNav } from "@/components/mail/MailNav";
import { ReadingForm } from "@/components/mail/ReadingForm";
import { IfMay } from "@/components/mail/Rights";
import { SamplesButton } from "@/components/mail/SamplesButton";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/mail/mail.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mail settings · Inbox app" };

export default async function MailSettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [preferences, senders] = await Promise.all([myPreferences(), listPictureSenders(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Reading" description={"How mail is shown to you, in every mailbox you use. Changes are saved at once."} actions={account.provider === "sandbox" ? <IfMay need="mailbox"><SamplesButton /></IfMay> : undefined} />
      <SetupNav />
      <ReadingForm preferences={preferences} languages={[...TRANSLATE_LANGUAGES]} senders={senders.map((sender) => sender.email)} />
    </>
  );
}
