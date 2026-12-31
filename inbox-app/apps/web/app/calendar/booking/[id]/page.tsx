import { getBookingPage, getBookingType, getCalendarSettings, getDb, listBookings, listCalendars } from "@app/db";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { BookingTable } from "@/components/booking/BookingTable";
import { BookingTypeForm } from "@/components/booking/HostForms";
import { publicOrigin } from "@/components/booking/origin";
import { ConfirmButton } from "@/components/calendar/controls";
import { Badge, Card, CopyButton, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function BookingTypePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const type = await getBookingType(db, account.id, (await params).id);
  if (!type) notFound();
  const [page, settings, calendars, next] = await Promise.all([getBookingPage(db, account.id), getCalendarSettings(db, account.id), listCalendars(db, account.id), listBookings(db, account.id, { view: "upcoming", typeId: type.id, limit: 5 })]);
  const address = `${publicOrigin(await headers())}/book/${page?.handle ?? "your-page"}`;
  const open = page?.enabled && type.enabled;
  const { id, enabled: _enabled, position: _position, upcoming: _upcoming, total: _total, createdAt: _createdAt, ...initial } = type;
  return (
    <>
      <PageHeader eyebrow="Booking" title={type.name} actions={<><Badge tone={open ? "good" : "neutral"}>{open ? "Can be booked" : "Cannot be booked"}</Badge>{open && <><CopyButton size="md" text={`${address}/${type.slug}`} label="Copy link" /><LinkButton href={`/book/${page.handle}/${type.slug}`} icon="eye">Look at it</LinkButton></>}</>} />
      <Stack gap={6}>
        {next.total > 0 && <Section title="Next bookings" actions={<LinkButton size="sm" href={`/calendar/booking/bookings?type=${type.id}`}>All of this type</LinkButton>}><Card flush><BookingTable bookings={next.bookings} zone={settings.timezone} caption="Next bookings" /></Card></Section>}
        <BookingTypeForm id={id} initial={initial} address={address} calendars={calendars.filter((one) => !one.readOnly).map(({ id: calendarId, name }) => ({ id: calendarId, name }))} hours={settings.hours} weekStart={settings.weekStart} />
        <Row><ConfirmButton url={`/api/booking/types/${id}`} label="Delete booking type" title={`Delete “${type.name}”?`} message={`Its page disappears. ${type.upcoming ? `The ${type.upcoming} bookings still to come stay, and guests can cancel but not move them.` : "Bookings already made stay in the list."}`} done="Booking type deleted" goTo="/calendar/booking" /></Row>
      </Stack>
    </>
  );
}
