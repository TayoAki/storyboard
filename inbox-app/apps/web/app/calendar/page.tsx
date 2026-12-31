import { addDays, startOfWeek, wallParts } from "@app/core";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { loadView } from "@/components/calendar/load";
import { weekTitle } from "@/components/calendar/view";
import { EmptyCalendar, Legend, TimeGrid, ViewBar } from "@/components/calendar/Views";
import { PageHeader, SectionNav, Stack, WidePage } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The week. */
export default async function CalendarPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const view = await loadView(account, (await searchParams).date, (day, weekStart) => ({ from: startOfWeek(day, weekStart), days: 7 }));
  return (
    <WidePage>
      <PageHeader title="Calendar" description="Your events, bookings and the outside calendars you connected." />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={4}>
        <ViewBar path="/calendar" day={view.day} previous={addDays(view.day, -7)} next={addDays(view.day, 7)} title={weekTitle(view.days)} zone={view.zone} />
        {view.empty && <EmptyCalendar sandbox={account.provider === "sandbox"} />}
        <TimeGrid all={view.all} days={view.days} zone={view.zone} today={view.today} nowMinutes={wallParts(new Date(), view.zone).minutes} />
        <Legend calendars={view.calendars} />
      </Stack>
    </WidePage>
  );
}
