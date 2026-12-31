import { actorProblem, getDb, hostCancelBooking, hostMoveBooking, markBookingSeen } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { emailOrigin, guestAnswer, outcome } from "@/app/api/book/shared";
import { readBody, refuse } from "@/app/api/calendar/shared";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("seen") }),
  z.object({ action: z.literal("cancel"), reason: z.string().max(2000) }),
  z.object({ action: z.literal("move"), start: z.iso.datetime() }),
]);

/** What the host does with a booking. Moving and cancelling email the guest. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const account = await requireAccount();
  const db = getDb();
  const { id } = await params;
  if (body.data.action === "seen") return (await markBookingSeen(db, account.id, id)) ? NextResponse.json({ ok: true }) : refuse(404, "That booking was not found.");
  const refused = actorProblem(account.id, "send");
  if (refused) return refuse(403, refused);
  if (body.data.action === "cancel") return outcome(await hostCancelBooking(db, account.id, id, { reason: body.data.reason, origin: emailOrigin(request) }));
  const moved = await hostMoveBooking(db, account.id, id, { start: new Date(body.data.start), origin: emailOrigin(request) });
  // The new links are the guest's: they go into the email and not to the host's screen.
  return moved.ok ? guestAnswer({ ok: true, emailed: moved.emailed }) : outcome(moved);
}
