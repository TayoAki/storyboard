import { addDays } from "@app/core";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { loadView } from "@/components/calendar/load";
import { weekTitle } from "@/components/calendar/view";
import { AgendaView, ViewBar } from "@/components/calendar/Views";
import { Card, EmptyState, PageHeader, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const DAYS = 28;

/** Four weeks as a list, only the days with something on them. */
export default async function AgendaPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const view = await loadView(account, (await searchParams).date, (day) => ({ from: day, days: DAYS }));
  return (
    <>
      <PageHeader title="Agenda" eyebrow="Calendar" />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={4}>
        <ViewBar path="/calendar/agenda" day={view.day} previous={addDays(view.day, -DAYS)} next={addDays(view.day, DAYS)} title={weekTitle(view.days)} zone={view.zone} />
        <Card>{view.all.length ? <AgendaView all={view.all} days={view.days} zone={view.zone} today={view.today} /> : <EmptyState compact icon="calendar" title="Nothing in these four weeks" />}</Card>
      </Stack>
    </>
  );
}
