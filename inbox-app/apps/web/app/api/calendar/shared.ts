import { NextResponse } from "next/server";
import { z } from "zod";

/** What the calendar and booking routes share: answers, and the shapes they accept. The database layer checks the meaning. */

export const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
/** A result from @app/db as an answer. "…was not found." is 404, whoever asks, so another person's id looks like one that does not exist. */
export function answer(result: { ok: true } | { ok: false; error: string }) {
  if (result.ok) return NextResponse.json(result);
  return refuse(/not found/.test(result.error) ? 404 : 400, result.error);
}
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, response: refuse(400, "Some of what was sent could not be read. Check the form and try again.") };
}

const text = (max: number) => z.string().max(max);
export const eventSchema = z.object({
  calendarId: text(100).optional(), title: text(500), description: text(20_000), location: text(1000), allDay: z.boolean(), startDay: text(10), startTime: text(5), endDay: text(10), endTime: text(5), timezone: text(64),
  repeat: text(500).nullable(), busy: z.boolean(), people: z.array(text(300)).max(100),
});
export const occurrenceField = text(40).optional();
export const rangesSchema = z.array(z.object({ start: text(5), end: text(5) })).max(6);
export const weekSchema = z.record(z.string().regex(/^[0-6]$/), rangesSchema);
export const calendarSchema = z.object({ name: text(200), color: z.number().int(), countsBusy: z.boolean() });
export const bookingPageSchema = z.object({ handle: text(100), hostName: text(200), intro: text(2000), enabled: z.boolean(), guestEmailCap: z.number(), tellHost: z.boolean() });
export const bookingTypeSchema = z.object({
  name: text(200), slug: text(100), description: text(3000), location: text(500), minutes: z.number(), stepMinutes: z.number(), bufferBefore: z.number(), bufferAfter: z.number(), noticeMinutes: z.number(), horizonDays: z.number(),
  dailyLimit: z.number().nullable(), hours: weekSchema.nullable(), calendarId: text(100).nullable(),
});
