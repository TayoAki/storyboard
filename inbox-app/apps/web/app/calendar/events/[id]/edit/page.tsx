import { allDayLabel, findOccurrence, rangeLabel } from "@app/core";
import { eventToInput, getCalendarEvent, getCalendarSettings, getDb, listCalendars, listEventPeople } from "@app/db";
import { notFound, redirect } from "next/navigation";
import { EventForm } from "@/components/calendar/EventForm";
import { oneParam, zoneList } from "@/components/calendar/load";
import { Card, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Change an event, or with ?on=<occurrence> one date of a series. */
export default async function EditEventPage({ params, searchParams }: Props & { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const event = await getCalendarEvent(db, account.id, decodeURIComponent((await params).id));
  if (!event) notFound();
  const back = `/calendar/events/${encodeURIComponent(event.id)}`;
  if (event.readOnly || event.bookingId) redirect(back);
  const { timezone } = await getCalendarSettings(db, account.id);
  const on = oneParam((await searchParams).on);
  const one = on && event.repeat ? findOccurrence(event, on, timezone) : null;
  if (on && !one) redirect(back);
  const [calendars, people] = [await listCalendars(db, account.id), (await listEventPeople(db, [event.id])).get(event.id) ?? []];
  return (
    <>
      <PageHeader eyebrow="Calendar" title={one ? "Change one date" : event.repeat ? "Edit the series" : "Edit event"} />
      <Card>
        <EventForm id={event.id} initial={eventToInput(event, people, one)} calendars={event.seriesId ? [] : calendars.filter((calendar) => !calendar.readOnly).map(({ id, name }) => ({ id, name }))} zones={zoneList(event.timezone)} series={event.repeat !== null}
          occurrence={one ? { key: one.key, label: one.startDate ? allDayLabel(one.startDate, one.endDate!) : rangeLabel(one.start, one.end, timezone) } : undefined} back={one ? `${back}?on=${encodeURIComponent(one.key)}` : back} />
      </Card>
    </>
  );
}
