import { getDb, updateCalendarSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, weekSchema } from "../shared";

const schema = z.object({ timezone: z.string().max(64), weekStart: z.number(), defaultMinutes: z.number(), hours: weekSchema }).partial();

/** Time zone (the account's own), week start, usual length and working hours: whichever are sent. */
export async function PATCH(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await updateCalendarSettings(getDb(), (await requireAccount()).id, body.data));
}
