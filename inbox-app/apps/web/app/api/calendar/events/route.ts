import { createCalendarEvent, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, eventSchema, readBody } from "../shared";

/** Add an event to one of the app's own calendars. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, eventSchema);
  if (!body.ok) return body.response;
  return answer(await createCalendarEvent(getDb(), (await requireAccount()).id, body.data));
}
