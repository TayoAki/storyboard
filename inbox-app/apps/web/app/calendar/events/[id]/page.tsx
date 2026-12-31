import { allDayLabel, describeRepeat, eventMeetingRef, findOccurrence, meetingHref, offsetLabel, parseRepeat, rangeLabel, wallParts, zoneName } from "@app/core";
import { getCalendarEvent, getCalendarSettings, getDb, listEventPeople } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteEventButton } from "@/components/calendar/controls";
import { oneParam } from "@/components/calendar/load";
import { ColorDot } from "@/components/calendar/Views";
import { Alert, Badge, Card, CodeBlock, DateTime, DescriptionList, DownloadButton, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const SOURCE = { person: "Added by you", import: "From an imported file", booking: "Booked on your page", outside: "From an outside calendar", sample: "Sample data" };

/** One event. ?on=<occurrence> picks a date of a series. */
export default async function EventPage({ params, searchParams }: Props & { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const event = await getCalendarEvent(db, account.id, decodeURIComponent((await params).id));
  if (!event) notFound();
  const { timezone: zone } = await getCalendarSettings(db, account.id);
  const on = oneParam((await searchParams).on);
  const one = on && event.repeat ? findOccurrence(event, on, zone) : null;
  const people = (await listEventPeople(db, [event.id])).get(event.id) ?? [];
  const rule = event.repeat ? parseRepeat(event.repeat) : null;
  const [start, end] = [one?.start ?? event.startsAt, one?.end ?? event.endsAt];
  const [startDate, endDate] = [one?.startDate ?? event.startDate, one?.endDate ?? event.endDate];
  const day = startDate ?? wallParts(start, zone).day;
  const fixed = event.readOnly || event.bookingId !== null;
  return (
    <>
      <PageHeader eyebrow="Calendar" title={event.title} actions={<>
        <LinkButton href={`/calendar?date=${day}`} icon="arrow-left">Back to the week</LinkButton>
        {!fixed && <LinkButton variant="primary" icon="edit" href={`/calendar/events/${encodeURIComponent(event.id)}/edit${one ? `?on=${encodeURIComponent(one.key)}` : ""}`}>{one ? "Change this date" : "Edit"}</LinkButton>}
      </>} />
      <Stack gap={5}>
        {people.length > 0 && <Row><LinkButton icon="users" href={event.repeat && !one ? `/meetings/series/${encodeURIComponent(event.id)}` : meetingHref(eventMeetingRef(event.id, one?.key ?? ""))}>{event.repeat && !one ? "Notes of every date" : "Prepare and take notes"}</LinkButton></Row>}
        {event.bookingId && <Alert tone="info" title="Someone booked this time" actions={<LinkButton size="sm" href={`/calendar/booking/bookings/${event.bookingId}`}>Open the booking</LinkButton>}>Move or cancel it there, so your guest is told.</Alert>}
        {event.readOnly && <Alert tone="info">This is a copy of an event in an outside calendar. Change it there.</Alert>}
        {event.seriesId && <Alert tone="info" actions={<LinkButton size="sm" href={`/calendar/events/${encodeURIComponent(event.seriesId)}`}>Open the series</LinkButton>}>This date was changed on its own. The rest of its series is as before.</Alert>}
        <Card>
          <DescriptionList items={[
            { term: "When", detail: <>{startDate && endDate ? allDayLabel(startDate, endDate) : rangeLabel(start, end, zone)}{!event.allDay && <div className="ui-muted">{zoneName(zone)}, {offsetLabel(start, zone)}</div>}{!event.allDay && event.timezone !== zone && <div className="ui-muted">{rangeLabel(start, end, event.timezone)} in {zoneName(event.timezone)}</div>}</> },
            ...(rule?.ok ? [{ term: "Repeats", detail: <>{describeRepeat(rule.rule)}{one && <> · <Link href={`/calendar/events/${encodeURIComponent(event.id)}/edit`}>change the whole series</Link></>}</> }] : []),
            ...(event.location ? [{ term: "Place", detail: event.location }] : []),
            { term: "Calendar", detail: <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><ColorDot color={event.color} />{event.calendarName}</span> },
            ...(people.length ? [{ term: "People", detail: <Stack gap={1}>{people.map((person) => <span key={person.email}>{person.name ? `${person.name} (${person.email})` : person.email}{person.organizer && <span className="ui-muted"> organiser</span>}</span>)}</Stack> }] : []),
            { term: "Shown as", detail: <Row><Badge>{event.busy ? "Busy" : "Free"}</Badge>{event.tentative && <Badge tone="warn">Not confirmed</Badge>}</Row> },
            { term: "Added", detail: <>{SOURCE[event.source]}, <DateTime value={event.createdAt} /></> },
          ]} />
        </Card>
        {event.description && <Card title="Notes"><CodeBlock>{event.description}</CodeBlock></Card>}
        <Row>
          <DownloadButton filename={`${event.title}.ics`} href={`/api/calendar/events/${encodeURIComponent(event.id)}/ics`}>Download as a file</DownloadButton>
          {!fixed && <DeleteEventButton id={event.id} title={event.title} occurrence={one?.key ?? null} repeats={event.repeat !== null} oneOfSeries={event.seriesId !== null} />}
        </Row>
      </Stack>
    </>
  );
}
