import { getBooking, getBookingType, getDb, typeSlots } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { slotWindow } from "@/app/api/book/shared";
import { refuse } from "@/app/api/calendar/shared";

/** Free times of a type, for the host moving a booking: ?from=YYYY-MM-DD&days=…&except=<booking> */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const db = getDb();
  const query = new URL(request.url).searchParams;
  const type = await getBookingType(db, account.id, (await params).id);
  if (!type) return refuse(404, "That booking type was not found.");
  const window = slotWindow(query.get("from") ?? "", Number(query.get("days")));
  if (!window) return refuse(400, "Those dates could not be read.");
  const except = query.get("except");
  const own = except ? await getBooking(db, account.id, except) : null;
  const slots = await typeSlots(db, account.id, type, { ...window, now: new Date(), except: own?.booking.id });
  return NextResponse.json({ slots: slots.map((slot) => slot.toISOString()) });
}
