import { getDb, getReplySettings, listOpenReplyThreads } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { ReplyBoard } from "@/components/replies/ReplyBoard";
import type { ReplyItem } from "@/components/replies/types";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RepliesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [threads, settings] = await Promise.all([listOpenReplyThreads(db, account.id), getReplySettings(db, account.id)]);

  const items: ReplyItem[] = threads.map((thread) => ({
    id: thread.id,
    state: thread.state as ReplyItem["state"],
    contactEmail: thread.contact_email,
    contactName: thread.contact_name,
    subject: thread.subject,
    reason: thread.reason,
    urgency: thread.urgency,
    since: thread.since.toISOString(),
    snoozedUntil: thread.snoozed_until?.toISOString() ?? null,
    canFollowUp: thread.last_inbound_message_id !== null,
    followUp:
      thread.followup && thread.followup.status !== "undone" && thread.followup.status !== "superseded"
        ? { id: thread.followup.id, status: thread.followup.status, body: thread.followup.body, error: thread.followup.error }
        : null,
  }));

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader
        title="Replies"
        description="Emails you still have to answer, and emails where you are waiting on someone else."
        actions={<LinkButton href="/replies/settings" icon="settings">Settings</LinkButton>}
      />
      <ReplyBoard items={items} now={new Date().toISOString()} overdueDays={settings.overdueDays} sandbox={account.provider === "sandbox"} />
    </>
  );
}
