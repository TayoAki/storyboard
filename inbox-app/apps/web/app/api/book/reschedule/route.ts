import { getDb, rescheduleByToken } from "@app/db";
import { z } from "zod";
import { callerAddress, emailOrigin, guestAnswer, outcome } from "../shared";

/** Signed out. Move a booking with the link from the email. The old links stop working and new ones are sent. */
export async function POST(request: Request) {
  const parsed = z.object({ token: z.string().max(100), start: z.iso.datetime() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return guestAnswer({ error: "Choose a time.", why: "invalid" }, 400);
  return outcome(await rescheduleByToken(getDb(), { token: parsed.data.token, start: new Date(parsed.data.start), source: callerAddress(request.headers), origin: emailOrigin(request) }));
}
