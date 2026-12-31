import { allDayLabel, describeRepeat, parseRepeat, rangeLabel } from "@app/core";
import { EVENT_PAGE, getCalendarSettings, getDb, listCalendars, searchCalendarEvents } from "@app/db";
import Link from "next/link";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { oneParam } from "@/components/calendar/load";
import { ColorDot } from "@/components/calendar/Views";
import { Button, Card, EmptyState, Field, Grid, Input, PageHeader, Pagination, SectionNav, Select, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SearchEventsPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const params = await searchParams;
  const [query, calendar, from, to] = [oneParam(params.q) ?? "", oneParam(params.calendar), oneParam(params.from), oneParam(params.to)];
  const page = Math.max(1, Math.floor(Number(oneParam(params.page))) || 1);
  const [settings, calendars] = await Promise.all([getCalendarSettings(db, account.id), listCalendars(db, account.id)]);
  const asked = Boolean(query || calendar || from || to);
  const found = asked ? await searchCalendarEvents(db, account.id, { query, calendarId: calendar, fromDay: from, toDay: to, page }, settings.timezone) : null;
  const address = (next: number) => `/calendar/search?${new URLSearchParams({ q: query, ...(calendar ? { calendar } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), page: String(next) })}`;
  return (
    <>
      <PageHeader title="Search events" eyebrow="Calendar" description="Looks in titles, places, notes and people, in every calendar, hidden ones too." />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={5}>
        <form action="/calendar/search">
          <Stack gap={4}>
            <Grid min={180}>
              <Field label="Words"><Input name="q" type="search" defaultValue={query} maxLength={200} /></Field>
              <Field label="Calendar"><Select name="calendar" defaultValue={calendar ?? ""} options={[{ value: "", label: "All" }, ...calendars.map((one) => ({ value: one.id, label: one.name }))]} /></Field>
              <Field label="From"><Input name="from" type="date" defaultValue={from} /></Field>
              <Field label="Up to"><Input name="to" type="date" defaultValue={to} /></Field>
            </Grid>
            <div><Button type="submit" variant="primary" icon="search">Search</Button></div>
          </Stack>
        </form>
        {!found ? null : found.total === 0 ? <EmptyState icon="search" title="No events found" description="Try fewer words or a longer period." /> : (
          <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(found.total / EVENT_PAGE))} hrefFor={address} summary={`${found.total} ${found.total === 1 ? "event" : "events"}`} />}>
            <SimpleTable caption="Events found" columns={[{ header: "Event" }, { header: "When" }, { header: "Calendar" }]} rows={found.events.map((event) => {
              const repeat = event.repeat ? parseRepeat(event.repeat) : null;
              return { key: event.id, cells: [
                <><Link href={`/calendar/events/${encodeURIComponent(event.id)}`}>{event.title}</Link>{event.location && <div className="ui-muted">{event.location}</div>}</>,
                <>{event.allDay ? allDayLabel(event.startDate!, event.endDate!) : rangeLabel(event.startsAt, event.endsAt, settings.timezone)}{repeat?.ok && <div className="ui-muted">{describeRepeat(repeat.rule)}</div>}</>,
                <span key="c" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><ColorDot color={event.color} />{event.calendarName}</span>,
              ] };
            })} />
          </Card>
        )}
      </Stack>
    </>
  );
}
