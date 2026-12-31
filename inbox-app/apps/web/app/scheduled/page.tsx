import { getDb, listScheduled } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { ScheduledList } from "@/components/scheduled/ScheduledList";
import { ScheduledTabs } from "@/components/scheduled/ScheduledTabs";
import { Alert, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const LIMIT = 500;

export default async function ScheduledPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { items, nextCursor } = await listScheduled(getDb(), account.id, { limit: LIMIT });
  return (
    <>
      <AutoRefresh seconds={10} />
      <PageHeader title="Scheduled" description="What your rules will do later. Change your mind about any of it before it runs." actions={<HelpLink article="delayed-actions" />} />
      <ScheduledTabs current="waiting" />
      {nextCursor && <Alert tone="info" title={`Showing the next ${LIMIT}`}>More are scheduled after these. Use the calendar to look further ahead.</Alert>}
      {items.length === 0 ? (
        <EmptyState icon="clock" title="Nothing is waiting to run" description="When a rule waits before it acts, for example “archive after 2 days unless I reply”, the action is listed here until its time comes." action={<LinkButton href="/rules">See your rules</LinkButton>} />
      ) : (
        <ScheduledList items={items} />
      )}
    </>
  );
}
