import { bookingByToken, findPublicType, getBookingType, getDb, slotRules, sourceFingerprint, typeSlots, withinRate } from "@app/db";
import { z } from "zod";
import { callerAddress, guestAnswer, slotWindow } from "../shared";

const schema = z.union([
  z.object({ handle: z.string().max(40), slug: z.string().max(40), from: z.string().max(10), days: z.number() }),
  z.object({ token: z.string().max(100), from: z.string().max(10), days: z.number() }),
]);

/**
 * Signed out. The free start times of one booking type in a few weeks, as
 * instants, and nothing else: not why a time is missing, not what is there.
 * A POST so that a link's secret never appears in an address.
 */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  const window = parsed.success ? slotWindow(parsed.data.from, parsed.data.days) : null;
  if (!parsed.success || !window) return guestAnswer({ error: "Those dates could not be read." }, 400);
  const db = getDb();
  const input = parsed.data;
  const linked = "token" in input ? await bookingByToken(db, input.token, "reschedule") : null;
  const found = "token" in input ? null : await findPublicType(db, input.handle, input.slug);
  const accountId = linked?.accountId ?? found?.accountId;
  const type = found?.type ?? (linked?.typeId ? await getBookingType(db, linked.accountId, linked.typeId) : null);
  if (!accountId || !type) return guestAnswer({ error: "This page was not found." }, 404);
  const now = new Date();
  if (!(await withinRate(db, accountId, slotRules(sourceFingerprint(accountId, callerAddress(request.headers))), now))) return guestAnswer({ error: "Too many requests for now. Please wait a few minutes." }, 429);
  const slots = await typeSlots(db, accountId, type, { ...window, now, except: linked?.id });
  return guestAnswer({ slots: slots.filter((slot) => slot.getTime() !== linked?.start.getTime()).map((slot) => slot.toISOString()) });
}
