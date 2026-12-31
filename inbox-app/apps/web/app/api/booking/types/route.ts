import { getDb, saveBookingType } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, bookingTypeSchema, readBody } from "@/app/api/calendar/shared";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, bookingTypeSchema);
  if (!body.ok) return body.response;
  return answer(await saveBookingType(getDb(), (await requireAccount()).id, body.data));
}
