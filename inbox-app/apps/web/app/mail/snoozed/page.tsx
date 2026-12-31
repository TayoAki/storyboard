import { getAccountSettings, getDb, listSnoozes, type SnoozeReason } from "@app/db";
import Link from "next/link";
import { FindNav } from "@/components/mail/MailNav";
import { SnoozedList } from "@/components/mail/SnoozedList";
import { threadHref } from "@/components/mail/types";
import { whenIn } from "@/components/mail/when";
import { Badge, Card, EmptyState, LinkButton, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Snoozed · Inbox app" };
const WHY: Record<SnoozeReason, string> = { time: "It was time", new_mail: "Somebody wrote", by_hand: "You brought it back" };

export default async function SnoozedPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [{ waiting, recent }, { timezone }] = await Promise.all([listSnoozes(db, account.id), getAccountSettings(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Snoozed" description={`Conversations out of the inbox until a time you chose. Times are ${timezone.replace(/_/g, " ")} time.`} />
      <FindNav />
      <Stack gap={5}>
        {waiting.length === 0
          ? <EmptyState icon="clock" title="Nothing is snoozed" description="Snooze a conversation to have it leave the inbox and come back when you can deal with it. It comes back sooner if somebody writes in it." action={<LinkButton href="/mail">Open the inbox</LinkButton>} />
          : <SnoozedList rows={waiting.map((row) => ({ id: row.id, threadId: row.threadId, subject: row.subject, who: row.who, when: whenIn(row.until, timezone), snoozeFailed: row.snoozeFailed }))} />}
        {recent.length > 0 && (
          <Card flush title="Came back lately">
            <SimpleTable
              caption="Conversations that came back" columns={[{ header: "Conversation" }, { header: "Why" }, { header: "When" }]}
              rows={recent.map((row) => ({
                key: row.id,
                cells: [
                  <Link key="s" href={threadHref(row.threadId)} style={{ overflowWrap: "anywhere" }}>{row.subject || "(no subject)"}</Link>,
                  row.returnFailed ? <Badge key="w" tone="bad" icon="alert">Could not be put back. Look under Archived.</Badge> : row.status === "gone" ? "It was not in the mailbox any more" : row.returnedBecause ? WHY[row.returnedBecause] : "",
                  row.returnedAt ? whenIn(row.returnedAt, timezone) : "",
                ],
              }))}
            />
          </Card>
        )}
      </Stack>
    </>
  );
}
