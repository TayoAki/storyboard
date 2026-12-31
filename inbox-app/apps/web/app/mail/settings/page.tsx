import { getDb, getMailPreferences, listPictureSenders, TRANSLATE_LANGUAGES } from "@app/db";
import { SetupNav } from "@/components/mail/MailNav";
import { ReadingForm } from "@/components/mail/ReadingForm";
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
  const [preferences, senders] = await Promise.all([getMailPreferences(db, account.id), listPictureSenders(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Reading" description={`How mail is shown and handled in ${account.email}. Changes are saved at once.`} actions={account.provider === "sandbox" ? <SamplesButton /> : undefined} />
      <SetupNav />
      <ReadingForm preferences={preferences} languages={[...TRANSLATE_LANGUAGES]} senders={senders.map((sender) => sender.email)} />
    </>
  );
}
