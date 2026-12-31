import { createBooking, getDb } from "@app/db";
import { z } from "zod";
import { callerAddress, emailOrigin, guestAnswer, outcome } from "../shared";

const schema = z.object({ handle: z.string().max(40), slug: z.string().max(40), start: z.iso.datetime(), name: z.string().max(400), email: z.string().max(400), note: z.string().max(5000), timezone: z.string().max(64) });

/** Signed out. Book a free time. Checks, limits and the rule against double booking are in createBooking. */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return guestAnswer({ error: "Check your name, your email address and the time.", why: "invalid" }, 400);
  const { handle, slug, start, name, email, note, timezone } = parsed.data;
  return outcome(await createBooking(getDb(), { handle, slug, start: new Date(start), guest: { name, email, note, timezone }, source: callerAddress(request.headers), origin: emailOrigin(request) }));
}
