import { createCalendar, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, calendarSchema, readBody } from "../shared";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, calendarSchema);
  if (!body.ok) return body.response;
  return answer(await createCalendar(getDb(), (await requireAccount()).id, body.data));
}
