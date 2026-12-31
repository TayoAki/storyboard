import { cancelByToken, getDb } from "@app/db";
import { z } from "zod";
import { emailOrigin, guestAnswer, outcome } from "../shared";

/** Signed out. Cancel with the link from the email. Opening the link only shows the booking; this is the button on it. */
export async function POST(request: Request) {
  const parsed = z.object({ token: z.string().max(100) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return guestAnswer({ error: "This link does not work.", why: "invalid" }, 400);
  return outcome(await cancelByToken(getDb(), { token: parsed.data.token, origin: emailOrigin(request) }));
}
