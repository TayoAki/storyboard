import { deleteBookingType, getDb, saveBookingType, switchBookingType } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, bookingTypeSchema, readBody, refuse } from "@/app/api/calendar/shared";

const GONE = "That booking type was not found.";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, bookingTypeSchema);
  if (!body.ok) return body.response;
  return answer(await saveBookingType(getDb(), (await requireAccount()).id, body.data, (await params).id));
}

/** Switch it on or off on the public page. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ enabled: z.boolean() }));
  if (!body.ok) return body.response;
  return (await switchBookingType(getDb(), (await requireAccount()).id, (await params).id, body.data.enabled)) ? NextResponse.json({ ok: true }) : refuse(404, GONE);
}

/** Delete it. Bookings already made stay. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteBookingType(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, GONE);
}
