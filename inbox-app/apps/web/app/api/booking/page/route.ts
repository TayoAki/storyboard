import { getDb, saveBookingPage } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, bookingPageSchema, readBody } from "@/app/api/calendar/shared";

/** Save the public page's address, name and switches. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, bookingPageSchema);
  if (!body.ok) return body.response;
  return answer(await saveBookingPage(getDb(), (await requireAccount()).id, body.data));
}
