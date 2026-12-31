import { getAccountSettings, getDb, listBlockedSenders } from "@app/db";
import Link from "next/link";
import { BlockedList } from "@/components/mail/BlockedList";
import { SetupNav } from "@/components/mail/MailNav";
import { dayIn } from "@/components/mail/when";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Blocked senders · Inbox app" };

export default async function BlockedPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [blocked, { timezone }] = await Promise.all([listBlockedSenders(db, account.id), getAccountSettings(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Blocked senders" description={<>Their new mail is labelled “Unsubscribed” and archived, never deleted. It is the same list as on <Link href="/senders">Senders</Link>.</>} />
      <SetupNav />
      <BlockedList rows={blocked.map((row) => ({ id: row.id, email: row.email, name: row.name, since: row.blockedAt && dayIn(row.blockedAt, timezone), caught: row.caught, last: row.lastCaught && { decisionId: row.lastCaught.decisionId, subject: row.lastCaught.subject, when: dayIn(row.lastCaught.at, timezone) } }))} />
    </>
  );
}
