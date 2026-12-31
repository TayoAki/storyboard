import { addDays, dayLabel, wallParts } from "@app/core";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { loadView } from "@/components/calendar/load";
import { Legend, TimeGrid, ViewBar } from "@/components/calendar/Views";
import { PageHeader, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function DayPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const view = await loadView(account, (await searchParams).date, (day) => ({ from: day, days: 1 }));
  return (
    <>
      <PageHeader title="Day" eyebrow="Calendar" />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={4}>
        <ViewBar path="/calendar/day" day={view.day} previous={addDays(view.day, -1)} next={addDays(view.day, 1)} title={dayLabel(view.day)} zone={view.zone} />
        <TimeGrid all={view.all} days={view.days} zone={view.zone} today={view.today} nowMinutes={wallParts(new Date(), view.zone).minutes} />
        <Legend calendars={view.calendars} />
      </Stack>
    </>
  );
}
