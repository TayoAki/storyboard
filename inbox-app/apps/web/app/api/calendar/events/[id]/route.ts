import { deleteCalendarEvent, getDb, updateCalendarEvent } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, eventSchema, occurrenceField, readBody } from "../../shared";

const change = eventSchema.extend({ occurrence: occurrenceField });
const removal = z.object({ scope: z.enum(["one", "following", "all"]), occurrence: occurrenceField });

/** Change an event, or with `occurrence` one date of a series. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, change);
  if (!body.ok) return body.response;
  const { occurrence, ...input } = body.data;
  return answer(await updateCalendarEvent(getDb(), (await requireAccount()).id, (await params).id, input, occurrence));
}

/** Delete an event, one date of a series, or a date and those after it. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, removal);
  if (!body.ok) return body.response;
  return answer(await deleteCalendarEvent(getDb(), (await requireAccount()).id, (await params).id, body.data.scope, body.data.occurrence));
}
