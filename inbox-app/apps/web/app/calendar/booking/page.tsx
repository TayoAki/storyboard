import { durationLabel } from "@app/core";
import { getBookingPage, getCalendarSettings, getDb, listBookings, listBookingTypes } from "@app/db";
import { headers } from "next/headers";
import Link from "next/link";
import { BookingTable } from "@/components/booking/BookingTable";
import { TypeSwitch } from "@/components/booking/HostForms";
import { publicOrigin } from "@/components/booking/origin";
import { SampleButton } from "@/components/calendar/controls";
import { BOOKING_LINKS } from "@/components/calendar/links";
import { Alert, Badge, Card, CopyButton, EmptyState, Grid, Grow, LinkButton, PageHeader, Row, Section, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function BookingTypesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [page, types, next, settings] = await Promise.all([getBookingPage(db, account.id), listBookingTypes(db, account.id), listBookings(db, account.id, { view: "upcoming", limit: 5 }), getCalendarSettings(db, account.id)]);
  const address = page && `${publicOrigin(await headers())}/book/${page.handle}`;
  return (
    <>
      <PageHeader title="Booking" description="Let people pick a free time with you. They see only free times, never your calendar." actions={types.length > 0 && <LinkButton href="/calendar/booking/new" variant="primary" icon="plus">New booking type</LinkButton>} />
      <SectionNav label="Booking" links={BOOKING_LINKS} />
      <Stack gap={6}>
        {!page ? <Alert tone="info" title="Your page has no address yet" actions={<LinkButton size="sm" href="/calendar/booking/page">Set up the page</LinkButton>}>Choose the address and the name your guests see. Until then nobody can book.</Alert>
          : !page.enabled ? <Alert tone="warn" title="Your page is off" actions={<LinkButton size="sm" href="/calendar/booking/page">Page settings</LinkButton>}>Nobody can see it or book.</Alert>
          : <Alert tone="good" title="Your page is open" actions={<><CopyButton text={address!} label="Copy address" /><LinkButton size="sm" href={`/book/${page.handle}`} icon="eye">Look at it</LinkButton></>}><span style={{ overflowWrap: "anywhere" }}>{address}</span></Alert>}
        {types.length === 0 ? (
          <EmptyState icon="clock" title="No booking types yet" description="A booking type is something people can book: how long it takes, when, and how much room you need around it." action={<Row justify="center"><LinkButton href="/calendar/booking/new" variant="primary" icon="plus">New booking type</LinkButton>{account.provider === "sandbox" && <SampleButton />}</Row>} />
        ) : (
          <Grid min={280}>
            {types.map((type) => (
              <Card key={type.id} fill footer={<><LinkButton size="sm" href={`/calendar/booking/${type.id}`} icon="edit">Open</LinkButton>{page?.enabled && type.enabled && !type.stopped && <CopyButton text={`${address}/${type.slug}`} label="Copy link" />}</>}>
                <Row align="start">
                  <Grow style={{ overflowWrap: "anywhere" }}><Link href={`/calendar/booking/${type.id}`}><strong>{type.name}</strong></Link><div className="ui-muted">{durationLabel(type.minutes)}{type.location && ` · ${type.location}`}<br />{type.upcoming} to come, {type.total} in all</div>{type.enabled && type.stopped && <Badge tone="warn">Stopped</Badge>}</Grow>
                  <TypeSwitch id={type.id} name={type.name} enabled={type.enabled} />
                </Row>
              </Card>
            ))}
          </Grid>
        )}
        {next.total > 0 && <Section title="Next bookings" actions={<LinkButton size="sm" href="/calendar/booking/bookings">All bookings</LinkButton>}><Card flush><BookingTable bookings={next.bookings} zone={settings.timezone} caption="Next bookings" /></Card></Section>}
      </Stack>
    </>
  );
}
