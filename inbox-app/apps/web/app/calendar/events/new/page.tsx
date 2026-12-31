import { addDays, isClockTime, isRealDay, clockMinutes, minutesToClock, wallParts } from "@app/core";
import { getCalendarSettings, getDb, listCalendars, type EventInput } from "@app/db";
import { EventForm } from "@/components/calendar/EventForm";
import { oneParam, zoneList } from "@/components/calendar/load";
import { Card, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** /calendar/events/new?date=YYYY-MM-DD&time=HH:MM */
export default async function NewEventPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const params = await searchParams;
  const [settings, calendars] = await Promise.all([getCalendarSettings(db, account.id), listCalendars(db, account.id)]);
  const now = wallParts(new Date(), settings.timezone);
  const date = oneParam(params.date);
  const time = oneParam(params.time);
  const startDay = isRealDay(date) ? date : now.day;
  const from = isClockTime(time) ? clockMinutes(time) : Math.min(23 * 60, (Math.floor(now.minutes / 60) + 1) * 60);
  const until = from + settings.defaultMinutes;
  const initial: EventInput = {
    title: "", description: "", location: "", allDay: false, startDay, startTime: minutesToClock(from), endDay: until >= 1440 ? addDays(startDay, 1) : startDay, endTime: minutesToClock(until % 1440), timezone: settings.timezone, repeat: null, busy: true, people: [],
  };
  return (
    <>
      <PageHeader title="New event" eyebrow="Calendar" />
      <Card><EventForm initial={initial} calendars={calendars.filter((one) => !one.readOnly).map(({ id, name }) => ({ id, name }))} zones={zoneList(settings.timezone)} back={`/calendar?date=${startDay}`} /></Card>
    </>
  );
}
