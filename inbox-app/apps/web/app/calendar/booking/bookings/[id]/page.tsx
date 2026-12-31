import { durationLabel, offsetLabel, rangeLabel, zoneName } from "@app/core";
import { getBooking, getCalendarSettings, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { HostBookingActions, MarkSeen } from "@/components/booking/HostActions";
import { ConfirmButton } from "@/components/calendar/controls";
import { zoneList } from "@/components/calendar/load";
import { Alert, Badge, Card, CodeBlock, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, SimpleTable, Stack, Timeline, TimelineItem, type Tone } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const STATUS: Record<string, [Tone, string]> = { queued: ["info", "Waiting"], sending: ["info", "Sending"], sent: ["good", "Sent"], failed: ["bad", "Not sent"], unknown: ["warn", "Check your Sent folder"], skipped: ["neutral", "Not needed"] };
const KIND = { confirmed: "Confirmation", moved: "New time", cancelled: "Cancellation" };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const found = await getBooking(db, account.id, (await params).id);
  if (!found) notFound();
  const { booking, history, emails } = found;
  const { timezone: zone } = await getCalendarSettings(db, account.id);
  const live = booking.status === "confirmed" && booking.start > new Date();
  const minutes = (booking.end.getTime() - booking.start.getTime()) / 60_000;
  return (
    <>
      {!booking.seen && <MarkSeen id={booking.id} />}
      {emails.some((email) => email.status === "queued" || email.status === "sending") && <AutoRefresh />}
      <PageHeader eyebrow="Bookings" title={`${booking.typeName}: ${booking.guestName}`} actions={<LinkButton href="/calendar/booking/bookings" icon="arrow-left">All bookings</LinkButton>} />
      <Stack gap={5}>
        {booking.status === "cancelled" && <Alert tone="warn" title={`Cancelled by ${booking.cancelledBy === "guest" ? "your guest" : "you"}`}>{booking.cancelledAt && <DateTime value={booking.cancelledAt} />}{booking.cancelReason && <div>Your message: {booking.cancelReason}</div>}</Alert>}
        <Card footer={live ? <HostBookingActions id={booking.id} typeId={booking.typeId} minutes={minutes} zone={zone} zones={zoneList(zone)} guest={booking.guestName} /> : undefined}>
          <DescriptionList items={[
            { term: "When", detail: <>{rangeLabel(booking.start, booking.end, zone)} <span className="ui-muted">{durationLabel(minutes)}</span><div className="ui-muted">{zoneName(zone)}, {offsetLabel(booking.start, zone)}</div>{booking.guestTimezone !== zone && <div className="ui-muted">For your guest: {rangeLabel(booking.start, booking.end, booking.guestTimezone)}, {zoneName(booking.guestTimezone)}</div>}</> },
            { term: "Guest", detail: <span style={{ overflowWrap: "anywhere" }}>{booking.guestName}<br /><Link href={`/mail/compose?to=${encodeURIComponent(booking.guestEmail)}`}>{booking.guestEmail}</Link><div className="ui-muted">As they typed it. The address was not checked.</div></span> },
            ...(booking.location ? [{ term: "Where", detail: booking.location }] : []),
            ...(booking.eventId ? [{ term: "In your calendar", detail: <Link href={`/calendar/events/${encodeURIComponent(booking.eventId)}`}>Open the event</Link> }] : []),
          ]} />
        </Card>
        {booking.guestNote && <Card title="Note from your guest"><CodeBlock>{booking.guestNote}</CodeBlock></Card>}
        <Card title="What happened">
          <Timeline>
            {history.map((entry, index) => <TimelineItem key={index} time={<DateTime value={entry.at} />} icon={entry.what === "cancelled" ? "close" : entry.what === "moved" ? "clock" : "check"} tone={entry.what === "cancelled" ? "bad" : "good"} title={`${entry.what === "booked" ? "Booked" : entry.what === "moved" ? "Moved" : "Cancelled"} by ${entry.who === "guest" ? "your guest" : "you"}`}>
              {entry.what === "moved" && entry.from && entry.to && `From ${rangeLabel(entry.from, new Date(entry.from.getTime() + minutes * 60_000), zone)} to ${rangeLabel(entry.to, new Date(entry.to.getTime() + minutes * 60_000), zone)}`}
            </TimelineItem>)}
          </Timeline>
        </Card>
        <Card title="Emails" flush>
          {emails.length === 0 ? <EmptyState compact icon="mail" title={booking.sample ? "Sample bookings send no emails" : "No emails"} /> : <SimpleTable caption="Emails about this booking" columns={[{ header: "Email" }, { header: "To" }, { header: "State" }]} rows={emails.map((email) => ({ key: email.id, cells: [
            KIND[email.kind], <span key="t" style={{ overflowWrap: "anywhere" }}>{email.to}{email.reader === "host" && <span className="ui-muted"> (you)</span>}</span>,
            <Stack key="s" gap={1}><span><Badge tone={STATUS[email.status]![0]}>{email.status === "skipped" && email.note?.includes("limit") ? "Not sent" : STATUS[email.status]![1]}</Badge></span>{email.note && <span className="ui-muted">{email.note}</span>}{email.canResend && booking.start > new Date() && <span><ConfirmButton url={`/api/booking/emails/${email.id}`} method="POST" icon="refresh" danger={false} label="Send again" title="Send this email again?" message="First check your Sent folder: it may have gone out after all." done="Sending it again" /></span>}</Stack>,
          ] }))} />}
        </Card>
      </Stack>
    </>
  );
}
