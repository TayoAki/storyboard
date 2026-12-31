import { randomUUID } from "node:crypto";
import { parseIcs, plainLine, repeatEnds, writeIcs, type IcsFile, type IcsOutput } from "@app/core";
import { EVENT_SELECT, insertEvent, listEventPeople, toCalendarEvent } from "./calendar-events";
import { calRefuse, getCalendar, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";

/** .ics files in and out. Reading one is described in packages/core/src/calendar-ics.ts. */

export type CalendarImport = { id: string; calendarId: string | null; calendarName: string | null; fileName: string; added: number; alreadyThere: number; skipped: { title: string; reason: string }[]; warnings: string[]; left: number; createdAt: Date; undoneAt: Date | null };

export async function readIcs(db: Queryable, accountId: string, text: string): Promise<CalResult<{ file: IcsFile }>> {
  return parseIcs(text, (await getCalendarSettings(db, accountId)).timezone);
}

/** Add a file's events to one calendar. An event the calendar already has (same uid) is left as it is, so importing twice adds nothing. */
export async function importIcs(db: Db, accountId: string, input: { calendarId: string; fileName: string; text: string }): Promise<CalResult<{ id: string; added: number; alreadyThere: number; skipped: number }>> {
  const read = await readIcs(db, accountId, input.text);
  if (!read.ok) return read;
  const { file } = read;
  if (file.events.length === 0) return calRefuse("The file has no events that can be added.");
  return db.tx(async (tx) => {
    const calendar = await getCalendar(tx, accountId, input.calendarId);
    if (!calendar) return calRefuse("That calendar was not found.");
    if (calendar.readOnly) return calRefuse("That is an outside calendar. This app only reads it.");
    const [total] = await tx.query<{ n: number }>("select count(*)::int as n from calendar_events where mail_account_id = $1", [accountId]);
    if (total!.n + file.events.length > 20_000) return calRefuse("That would be more than 20,000 events. Delete some first.");
    const id = `imp_${randomUUID()}`;
    await tx.query("insert into calendar_imports (id, mail_account_id, calendar_id, file_name, skipped, warnings) values ($1, $2, $3, $4, $5, $6)", [id, accountId, calendar.id, plainLine(input.fileName, 120) || "calendar.ics", JSON.stringify(file.skipped.slice(0, 200)), JSON.stringify(file.warnings)]);
    let added = 0;
    const series = new Map<string, string>();
    // Series first: a changed date hangs from its series.
    for (const event of [...file.events].sort((a, b) => Number(a.occurrenceKey !== null) - Number(b.occurrenceKey !== null))) {
      const seriesId = event.occurrenceKey ? series.get(event.uid) : undefined;
      // A changed date whose series is not in the file (or was already here) stands on its own.
      const uid = event.occurrenceKey && !seriesId ? `${event.uid}#${event.occurrenceKey}` : event.uid;
      const made = await insertEvent(tx, accountId, calendar.id, {
        ...event, uid, repeat: event.occurrenceKey ? null : event.repeat, people: event.attendees, repeatEndsAt: event.repeat && !event.occurrenceKey ? repeatEnds(event) : null, source: "import", importId: id,
        seriesId, occurrenceKey: seriesId ? event.occurrenceKey! : undefined,
      });
      if (!made) continue;
      added++;
      if (event.repeat && event.uid) series.set(event.uid, made);
    }
    const alreadyThere = file.events.length - added;
    await tx.query("update calendar_imports set added = $2, already_there = $3 where id = $1", [id, added, alreadyThere]);
    return { ok: true as const, id, added, alreadyThere, skipped: file.skipped.length };
  });
}

const toImport = (row: any): CalendarImport => ({ id: row.id, calendarId: row.calendar_id, calendarName: row.calendar_name, fileName: row.file_name, added: row.added, alreadyThere: row.already_there, skipped: row.skipped, warnings: row.warnings, left: row.left, createdAt: row.created_at, undoneAt: row.undone_at });
export async function listCalendarImports(db: Queryable, accountId: string, limit = 20): Promise<CalendarImport[]> {
  return (await db.query(
    `select i.*, c.name as calendar_name, (select count(*)::int from calendar_events e where e.import_id = i.id) as left from calendar_imports i left join calendars c on c.id = i.calendar_id
     where i.mail_account_id = $1 order by i.created_at desc limit $2`,
    [accountId, limit],
  )).map(toImport);
}

/** Take an import back: every event it added goes, including ones edited since. */
export async function undoCalendarImport(db: Db, accountId: string, id: string): Promise<number | null> {
  return db.tx(async (tx) => {
    const rows = await tx.query("update calendar_imports set undone_at = now() where id = $1 and mail_account_id = $2 and undone_at is null returning id", [id, accountId]);
    if (rows.length === 0) return null;
    return (await tx.query("delete from calendar_events where import_id = $1 and mail_account_id = $2 returning id", [id, accountId])).length;
  });
}

/** One calendar (or one event with its changed dates) as an .ics file. */
export async function exportIcs(db: Queryable, accountId: string, input: { calendarId: string } | { eventId: string }, now = new Date()): Promise<{ name: string; text: string } | null> {
  const byCalendar = "calendarId" in input;
  const rows = byCalendar
    ? await db.query(`${EVENT_SELECT} where e.mail_account_id = $1 and e.calendar_id = $2 order by e.starts_at, e.id`, [accountId, input.calendarId])
    : await db.query(`${EVENT_SELECT} where e.mail_account_id = $1 and (e.id = $2 or e.series_id = $2) order by e.series_id nulls first, e.id`, [accountId, input.eventId]);
  const calendar = byCalendar ? await getCalendar(db, accountId, input.calendarId) : null;
  if (byCalendar ? !calendar : rows.length === 0) return null;
  const people = await listEventPeople(db, rows.map((row) => row.id));
  const events: IcsOutput[] = rows.map(toCalendarEvent).map((event) => ({
    uid: event.uid, title: event.title, description: event.description, location: event.location, allDay: event.allDay, startsAt: event.startsAt, endsAt: event.endsAt, startDate: event.startDate, endDate: event.endDate,
    timezone: event.timezone, repeat: event.repeat, exdates: event.exdates, occurrenceKey: event.occurrenceKey, busy: event.busy, tentative: event.tentative, attendees: people.get(event.id) ?? [], updatedAt: event.updatedAt,
  }));
  const name = calendar?.name ?? events[0]!.title;
  return { name, text: writeIcs({ name, events, now }) };
}
