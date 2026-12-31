import { deleteCalendar, getDb, updateCalendar } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, calendarSchema, readBody } from "../../shared";

const patch = calendarSchema.partial().extend({ visible: z.boolean().optional(), isDefault: z.literal(true).optional() });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, patch);
  if (!body.ok) return body.response;
  return answer(await updateCalendar(getDb(), (await requireAccount()).id, (await params).id, body.data));
}

/** Delete a calendar and its events. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteCalendar(getDb(), (await requireAccount()).id, (await params).id));
}
