import { getDb, listScheduledBetween } from "@app/db";
import { Calendar } from "@/components/scheduled/Calendar";
import { addDays, isMonth, monthWeeks } from "@/components/scheduled/month";
import { ScheduledTabs } from "@/components/scheduled/ScheduledTabs";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ScheduledCalendarPage({ searchParams }: { searchParams: Promise<{ month?: string | string[]; day?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const wanted = String(query.month ?? "");
  const month = isMonth(wanted) ? wanted : today.slice(0, 7);
  const days = monthWeeks(month).flat();
  const asked = String(query.day ?? "");
  const day = asked.startsWith(month) && days.includes(asked) ? asked : today.startsWith(month) ? today : `${month}-01`;
  // A day more on each side: the reader's days start up to 14 hours away from UTC's.
  const items = await listScheduledBetween(getDb(), account.id, new Date(addDays(days[0]!, -1)), new Date(addDays(days.at(-1)!, 2)));
  return (
    <>
      <PageHeader title="Scheduled" description="What will run and when, and what became of the rest." />
      <ScheduledTabs current="calendar" />
      <Calendar month={month} day={day} items={items} />
    </>
  );
}
