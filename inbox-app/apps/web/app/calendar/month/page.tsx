import { addMonths, monthGrid, monthLabel } from "@app/core";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { loadView } from "@/components/calendar/load";
import { Legend, MonthView, ViewBar } from "@/components/calendar/Views";
import { PageHeader, SectionNav, Stack, WidePage } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function MonthPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const view = await loadView(account, (await searchParams).date, (day, weekStart) => { const days = monthGrid(day, weekStart); return { from: days[0]!, days: days.length }; });
  return (
    <WidePage>
      <PageHeader title="Month" eyebrow="Calendar" />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={4}>
        <ViewBar path="/calendar/month" day={view.day} previous={addMonths(view.day, -1)} next={addMonths(view.day, 1)} title={monthLabel(view.day)} zone={view.zone} />
        <MonthView all={view.all} days={view.days} month={view.day.slice(0, 7)} zone={view.zone} today={view.today} />
        <Legend calendars={view.calendars} />
      </Stack>
    </WidePage>
  );
}
