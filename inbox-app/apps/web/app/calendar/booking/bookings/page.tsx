import { BOOKING_LIST_PAGE, bookingCounts, getCalendarSettings, getDb, listBookings, listBookingTypes, type BookingView } from "@app/db";
import { BookingTable } from "@/components/booking/BookingTable";
import { BOOKING_LINKS } from "@/components/calendar/links";
import { oneParam } from "@/components/calendar/load";
import { Button, ButtonGroup, Card, EmptyState, Field, Grid, Input, LinkButton, PageHeader, Pagination, SectionNav, Select, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const VIEWS: Record<BookingView, string> = { upcoming: "To come", past: "Past", cancelled: "Cancelled", all: "All" };

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const params = await searchParams;
  const asked = oneParam(params.view) ?? "";
  const view = (Object.hasOwn(VIEWS, asked) ? asked : "upcoming") as BookingView;
  const [typeId, query] = [oneParam(params.type), oneParam(params.q)];
  const page = Math.max(1, Math.floor(Number(oneParam(params.page))) || 1);
  const [found, counts, types, settings] = await Promise.all([listBookings(db, account.id, { view, typeId, query, page }), bookingCounts(db, account.id), listBookingTypes(db, account.id), getCalendarSettings(db, account.id)]);
  const address = (patch: Record<string, string>) => `/calendar/booking/bookings?${new URLSearchParams({ view, ...(typeId ? { type: typeId } : {}), ...(query ? { q: query } : {}), ...patch })}`;
  return (
    <>
      <PageHeader eyebrow="Booking" title="Bookings" />
      <SectionNav label="Booking" links={BOOKING_LINKS} />
      <Stack gap={4}>
        <ButtonGroup label="Which bookings">{(Object.keys(VIEWS) as BookingView[]).map((one) => <LinkButton key={one} href={address({ view: one, page: "1" })} variant={one === view ? "primary" : "secondary"} aria-current={one === view ? "page" : undefined}>{VIEWS[one]} {counts[one]}</LinkButton>)}</ButtonGroup>
        <form action="/calendar/booking/bookings">
          <input type="hidden" name="view" value={view} />
          <Grid min={200}>
            <Field label="Guest or note"><Input name="q" type="search" defaultValue={query} maxLength={200} /></Field>
            <Field label="Booking type"><Select name="type" defaultValue={typeId ?? ""} options={[{ value: "", label: "All" }, ...types.map((type) => ({ value: type.id, label: type.name }))]} /></Field>
            <div style={{ alignSelf: "end" }}><Button type="submit" icon="search">Search</Button></div>
          </Grid>
        </form>
        {found.total === 0 ? <EmptyState icon="calendar" title={query || typeId ? "No bookings match" : view === "upcoming" ? "No bookings to come" : "Nothing here"} description={query || typeId ? "Try other words or another type." : "Share the address of your page to get some."} />
          : <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(found.total / BOOKING_LIST_PAGE))} hrefFor={(next) => address({ page: String(next) })} summary={`${found.total} ${found.total === 1 ? "booking" : "bookings"}`} />}><BookingTable bookings={found.bookings} zone={settings.timezone} caption="Bookings" /></Card>}
      </Stack>
    </>
  );
}
