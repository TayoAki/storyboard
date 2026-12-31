import { addDays, startOfDay, wallParts } from "@app/core";
import { getCalendar, getCalendarSettings, getDb, listOccurrences } from "@app/db";
import { notFound } from "next/navigation";
import { CalendarEditor, ConfirmButton, MakeDefaultButton } from "@/components/calendar/controls";
import { AgendaView, ColorDot } from "@/components/calendar/Views";
import { Badge, Card, DownloadButton, EmptyState, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function CalendarDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const calendar = await getCalendar(db, account.id, (await params).id);
  if (!calendar) notFound();
  const { timezone: zone } = await getCalendarSettings(db, account.id);
  const today = wallParts(new Date(), zone).day;
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const all = await listOccurrences(db, account.id, { from: startOfDay(today, zone), to: startOfDay(addDays(today, 14), zone), zone, calendarId: calendar.id });
  return (
    <>
      <PageHeader eyebrow="Calendars" title={calendar.name} actions={<LinkButton href="/calendar/calendars" icon="arrow-left">All calendars</LinkButton>} />
      <Stack gap={5}>
        <Row gap={3}><ColorDot color={calendar.color} /><span>{calendar.events} {calendar.events === 1 ? "event" : "events"}</span>{calendar.isDefault && <Badge tone="accent">New events go here</Badge>}{calendar.readOnly && <Badge>Copied from {calendar.connectionLabel}. Read only</Badge>}</Row>
        <Card title="Next two weeks">{all.length ? <AgendaView all={all} days={days} zone={zone} today={today} /> : <EmptyState compact icon="calendar" title="Nothing in the next two weeks" />}</Card>
        <Card title="Settings"><CalendarEditor id={calendar.id} initial={{ name: calendar.name, color: calendar.color, countsBusy: calendar.countsBusy }} nameFixed={calendar.readOnly} /></Card>
        <Card title="More">
          <Row>
            <DownloadButton filename={`${calendar.name}.ics`} href={`/api/calendar/calendars/${calendar.id}/export`}>Export as a file</DownloadButton>
            {!calendar.readOnly && !calendar.isDefault && <MakeDefaultButton id={calendar.id} />}
            {!calendar.readOnly && !calendar.isDefault && <ConfirmButton url={`/api/calendar/calendars/${calendar.id}`} label="Delete calendar" title={`Delete “${calendar.name}”?`} message={`Its ${calendar.events} events go too. This cannot be undone. Export it first if you may want them back.`} done="Calendar deleted" goTo="/calendar/calendars" />}
          </Row>
        </Card>
      </Stack>
    </>
  );
}
