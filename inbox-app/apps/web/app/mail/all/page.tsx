import { getDb, listMailboxes } from "@app/db";
import { AllMailboxes } from "@/components/mail/AllMailboxes";
import { FindNav } from "@/components/mail/MailNav";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount, currentUser } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "All mailboxes · Inbox app" };

/** Every inbox of this person in one list. */
export default async function AllMailboxesPage() {
  const user = await currentUser();
  if (!user) return null;
  const [mailboxes, account] = await Promise.all([listMailboxes(getDb(), user.id), currentAccount()]);
  const active = mailboxes.filter((box) => box.status === "active").map(({ id, email, label, role }) => ({ id, email, label, viewOnly: role === "viewer" }));
  return (
    <>
      <PageHeader eyebrow="Mail" title="All mailboxes" description="The inboxes of all your mailboxes together. Opening a conversation switches to the mailbox it is in." />
      <FindNav />
      {active.length === 0 ? <EmptyState icon="inbox" title="No connected mailbox" action={<LinkButton href="/accounts">Mailboxes</LinkButton>} /> : <AllMailboxes mailboxes={active} current={account?.id ?? null} />}
    </>
  );
}
