import { rangeLabel } from "@app/core";
import type { HostBooking } from "@app/db";
import Link from "next/link";
import { Badge, SimpleTable } from "@/components/ui";

/** Bookings in a table, in the host's time zone. */
export function BookingTable({ bookings, zone, caption }: { bookings: HostBooking[]; zone: string; caption: string }) {
  return (
    <SimpleTable caption={caption} columns={[{ header: "When" }, { header: "Guest" }, { header: "What" }, { header: "" }]} rows={bookings.map((one) => ({ key: one.id, cells: [
      <Link key="w" style={{ display: "inline-block", minWidth: 150 }} href={`/calendar/booking/bookings/${one.id}`}>{rangeLabel(one.start, one.end, zone)}</Link>,
      <span key="g" style={{ overflowWrap: "anywhere" }}>{one.guestName}<div className="ui-muted">{one.guestEmail}</div></span>, one.typeName,
      one.status === "cancelled" ? <Badge>Cancelled by {one.cancelledBy === "guest" ? "guest" : "you"}</Badge> : !one.seen ? <Badge tone="info">New</Badge> : null,
    ] }))} />
  );
}
