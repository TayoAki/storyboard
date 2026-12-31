import { bookingByToken, getDb } from "@app/db";
import { CancelBooking } from "@/components/booking/Guest";
import { GuestFrame } from "@/components/booking/GuestFrame";
import { EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";
// The address is the key, so it is not passed on to any other page.
export const metadata = { title: "Cancel your booking", referrer: "no-referrer" as const };

/** Signed out: the "cancel" link from a guest's email. Opening it changes nothing. */
export default async function CancelPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();
  const booking = await bookingByToken(db, token, "cancel");

  if (!booking) {
    return <GuestFrame title="Cancel your booking"><EmptyState icon="link" title="This link does not work any more" description="It may have been used, the booking may have changed or begun, or a newer email may have a newer link." /></GuestFrame>;
  }

  const view = { typeName: booking.typeName, hostName: booking.hostName, start: booking.start.toISOString(), end: booking.end.toISOString(), location: booking.location, guestZone: booking.guestZone };
  return <GuestFrame title="Cancel your booking"><CancelBooking token={token} booking={view} /></GuestFrame>;
}
