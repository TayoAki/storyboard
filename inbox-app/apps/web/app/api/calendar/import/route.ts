import { allDayLabel, ICS_LIMITS, icsRepeatText, rangeLabel } from "@app/core";
import { getCalendarSettings, getDb, importIcs, readIcs } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, refuse } from "../shared";

const schema = z.object({ text: z.string().max(ICS_LIMITS.bytes), fileName: z.string().max(300), calendarId: z.string().max(100).optional(), preview: z.boolean() });

/** Read an .ics file: with `preview` only say what is in it, otherwise add its events to a calendar. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  if (Number(request.headers.get("content-length") ?? 0) > ICS_LIMITS.bytes * 2) return refuse(413, "The file is too large. Files up to 2 MB can be read.");
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const account = await requireAccount();
  const db = getDb();
  const { text, fileName, calendarId, preview } = body.data;
  if (!preview) return calendarId ? answer(await importIcs(db, account.id, { calendarId, fileName, text })) : refuse(400, "Choose a calendar.");
  const read = await readIcs(db, account.id, text);
  if (!read.ok) return refuse(400, read.error);
  const { timezone } = await getCalendarSettings(db, account.id);
  const { file } = read;
  return NextResponse.json({
    ok: true, name: file.name, total: file.events.length, skipped: file.skipped.slice(0, 50), skippedTotal: file.skipped.length, warnings: file.warnings,
    sample: file.events.slice(0, 50).map((event) => ({ title: event.title, when: event.allDay ? allDayLabel(event.startDate!, event.endDate!) : rangeLabel(event.startsAt, event.endsAt, timezone), repeats: icsRepeatText(event), people: event.attendees.length })),
  });
}
