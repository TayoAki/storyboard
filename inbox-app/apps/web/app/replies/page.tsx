import { dueAt, getDb, getReminderSettings, getReplySettings, listOpenReplyThreads } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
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
  const [threads, settings, reminders] = await Promise.all([listOpenReplyThreads(db, account.id), getReplySettings(db, account.id), getReminderSettings(db, account.id)]);

  const items: ReplyItem[] = threads.map((thread) => ({
    id: thread.id,
    threadId: thread.thread_id,
    hasDraft: thread.has_draft,
    state: thread.state as ReplyItem["state"],
    contactEmail: thread.contact_email,
    contactName: thread.contact_name,
    subject: thread.subject,
    reason: thread.reason,
    urgency: thread.urgency,
    since: thread.since.toISOString(),
    snoozedUntil: thread.snoozed_until?.toISOString() ?? null,
    dueAt: dueAt({ state: thread.state, since: thread.since, snoozedUntil: thread.snoozed_until }, reminders)?.toISOString() ?? null,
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
        actions={
          <>
            <HelpLink article="reply-tracking" />
            <LinkButton href="/replies/reminders" icon="clock">Reminders</LinkButton>
            <LinkButton href="/replies/labels" icon="tag">Labels</LinkButton>
            <LinkButton href="/replies/drafts" icon="edit">Old drafts</LinkButton>
            <LinkButton href="/replies/settings" icon="settings">Settings</LinkButton>
          </>
        }
      />
      <ReplyBoard items={items} now={new Date().toISOString()} overdueDays={settings.overdueDays} sandbox={account.provider === "sandbox"} />
    </>
  );
}
