import { bookingByToken, getBookingType, getDb } from "@app/db";
import { RescheduleBooking } from "@/components/booking/Guest";
import { GuestFrame } from "@/components/booking/GuestFrame";
import { zoneList } from "@/components/calendar/load";
import { EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";
// The address is the key, so it is not passed on to any other page.
export const metadata = { title: "Choose another time", referrer: "no-referrer" as const };

/** Signed out: the "reschedule" link from a guest's email. Opening it changes nothing. */
export default async function ReschedulePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();
  const booking = await bookingByToken(db, token, "reschedule");
  const type = booking?.typeId ? await getBookingType(db, booking.accountId, booking.typeId) : null;
  if (!booking) {
    return <GuestFrame title="Choose another time"><EmptyState icon="link" title="This link does not work any more" description="It may have been used, the booking may have changed or begun, or a newer email may have a newer link." /></GuestFrame>;
  }
  if (!type) return <GuestFrame title="Choose another time"><EmptyState icon="calendar" title="This booking cannot be moved" description="It is no longer offered. You can still cancel it with the other link in your email." /></GuestFrame>;
  const view = { typeName: booking.typeName, hostName: booking.hostName, start: booking.start.toISOString(), end: booking.end.toISOString(), location: booking.location, guestZone: booking.guestZone };
  return <GuestFrame title="Choose another time"><RescheduleBooking token={token} booking={view} minutes={type.minutes} zones={zoneList(booking.guestZone)} /></GuestFrame>;
}
