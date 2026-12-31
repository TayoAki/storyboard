import { randomUUID } from "node:crypto";
import {
  addDays, findOccurrence, formatRepeat, instantAt, isClockTime, isRealDay, isValidTimeZone, occurrences, parseRepeat, plainAddress, plainLine, plainText, repeatEnds, startOfDay, wallParts,
  type BusyTime, type EventTimes, type Occurrence,
} from "@app/core";
import { calRefuse, defaultCalendarId, getCalendar, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";

/** Events: reading them by date, and making, changing and removing them. */

export type EventPerson = { email: string; name: string; organizer: boolean };
export type CalendarEvent = EventTimes & {
  id: string;
  calendarId: string;
  calendarName: string;
  color: number;
  /** Belongs to an outside calendar, so it cannot be changed here. */
  readOnly: boolean;
  uid: string;
  title: string;
  description: string;
  location: string;
  busy: boolean;
  tentative: boolean;
  source: "person" | "import" | "booking" | "outside" | "sample";
  seriesId: string | null;
  occurrenceKey: string | null;
  /** The live booking this event stands for; its time is changed on the booking. */
  bookingId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export const EVENT_SELECT = `select e.*, to_char(e.start_date, 'YYYY-MM-DD') as start_day, to_char(e.end_date, 'YYYY-MM-DD') as end_day, c.name as calendar_name, c.color, c.connection_id, c.visible, c.counts_busy,
    (select b.id from bookings b where b.event_id = e.id and b.status = 'confirmed' limit 1) as booking_id
  from calendar_events e join calendars c on c.id = e.calendar_id`;
export const toCalendarEvent = (row: any): CalendarEvent => ({
  id: row.id, calendarId: row.calendar_id, calendarName: row.calendar_name, color: row.color, readOnly: row.connection_id !== null, uid: row.uid, title: row.title, description: row.description, location: row.location,
  allDay: row.all_day, startsAt: row.starts_at, endsAt: row.ends_at, startDate: row.start_day, endDate: row.end_day, timezone: row.timezone, repeat: row.repeat_rule, exdates: row.exdates,
  busy: row.busy, tentative: row.tentative, source: row.source, seriesId: row.series_id, occurrenceKey: row.occurrence_key, bookingId: row.booking_id, createdAt: row.created_at, updatedAt: row.updated_at,
});

export type EventOccurrence = Occurrence & { event: CalendarEvent };
/** Rows that may have something in [$2, $3), with a day of room because all-day dates are read in the viewer's zone. */
const IN_WINDOW = `e.mail_account_id = $1 and e.starts_at < $3::timestamptz + interval '1 day' and (
  (e.repeat_rule is null and e.ends_at > $2::timestamptz - interval '1 day') or (e.repeat_rule is not null and (e.repeat_ends_at is null or e.repeat_ends_at > $2::timestamptz - interval '1 day')))`;
const MAX_ROWS = 5000;

function spread(rows: any[], from: Date, to: Date, zone: string, perEvent: number): EventOccurrence[] {
  // A changed occurrence stands in for the one it replaces.
  const replaced = new Map<string, string[]>();
  for (const row of rows) if (row.series_id) replaced.set(row.series_id, [...(replaced.get(row.series_id) ?? []), row.occurrence_key]);
  const out: EventOccurrence[] = [];
  for (const row of rows) {
    const event = toCalendarEvent(row);
    const times = event.repeat ? { ...event, exdates: [...event.exdates, ...(replaced.get(event.id) ?? [])] } : event;
    for (const one of occurrences(times, from, to, zone, perEvent)) out.push({ ...one, event });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime() || a.event.id.localeCompare(b.event.id));
}
/** Every changed occurrence of a series counts, wherever it was moved to: otherwise the original would show as well. */
const withReplacements = (where: string) => `${EVENT_SELECT} where (${where}) or (e.mail_account_id = $1 and e.series_id in (select e.id from calendar_events e where ${where} and e.repeat_rule is not null)) order by e.starts_at, e.id limit ${MAX_ROWS}`;

/** What is on between two moments, in time order. Hidden calendars are left out unless asked for. */
export async function listOccurrences(db: Queryable, accountId: string, input: { from: Date; to: Date; zone: string; calendarId?: string; includeHidden?: boolean }): Promise<EventOccurrence[]> {
  const rows = await db.query(withReplacements(IN_WINDOW), [accountId, input.from, input.to]);
  const all = spread(rows, input.from, input.to, input.zone, 500);
  const shown = new Set(rows.filter((row) => (input.calendarId ? row.calendar_id === input.calendarId : input.includeHidden || row.visible)).map((row) => row.id));
  return all.filter((one) => shown.has(one.event.id));
}

/** When the person is busy, from calendars that count. Bookings are left out: `bookingTimes` in booking-slots.ts brings them with their own room. */
export async function calendarBusyTimes(db: Queryable, accountId: string, input: { from: Date; to: Date; zone: string; withBookings?: boolean }): Promise<BusyTime[]> {
  const rows = await db.query(withReplacements(IN_WINDOW), [accountId, input.from, input.to]);
  const counted = new Set(rows.filter((row) => row.counts_busy && row.busy && (input.withBookings || row.booking_id === null)).map((row) => row.id));
  return spread(rows, input.from, input.to, input.zone, 2000).filter((one) => counted.has(one.event.id)).map(({ start, end }) => ({ start, end }));
}

export async function getCalendarEvent(db: Queryable, accountId: string, id: string): Promise<CalendarEvent | null> {
  const [row] = await db.query(`${EVENT_SELECT} where e.mail_account_id = $1 and e.id = $2`, [accountId, id]);
  return row ? toCalendarEvent(row) : null;
}
export async function listEventPeople(db: Queryable, eventIds: string[]): Promise<Map<string, EventPerson[]>> {
  const people = new Map<string, EventPerson[]>();
  for (const row of await db.query("select event_id, email, name, organizer from calendar_event_people where event_id = any($1) order by organizer desc, email", [eventIds]))
    people.set(row.event_id, [...(people.get(row.event_id) ?? []), { email: row.email, name: row.name, organizer: row.organizer }]);
  return people;
}

export type EventSearch = { query: string; calendarId?: string; fromDay?: string; toDay?: string; page?: number };
export const EVENT_PAGE = 30;
/** Search titles, places, notes and people. A series appears once. */
export async function searchCalendarEvents(db: Queryable, accountId: string, input: EventSearch, zone: string): Promise<{ events: CalendarEvent[]; total: number }> {
  const like = `%${input.query.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%`;
  const from = input.fromDay && isRealDay(input.fromDay) ? startOfDay(input.fromDay, zone) : null;
  const to = input.toDay && isRealDay(input.toDay) ? startOfDay(addDays(input.toDay, 1), zone) : null;
  const where = `e.mail_account_id = $1 and (e.title ilike $2 or e.location ilike $2 or e.description ilike $2 or exists (select 1 from calendar_event_people p where p.event_id = e.id and (p.email ilike $2 or p.name ilike $2)))
    and ($3::text is null or e.calendar_id = $3) and ($5::timestamptz is null or e.starts_at < $5)
    and ($4::timestamptz is null or case when e.repeat_rule is null then e.ends_at > $4 else e.repeat_ends_at is null or e.repeat_ends_at > $4 end)`;
  const params = [accountId, like, input.calendarId || null, from, to];
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from calendar_events e where ${where}`, params);
  const rows = await db.query(`${EVENT_SELECT} where ${where} order by e.starts_at desc, e.id limit ${EVENT_PAGE} offset $6`, [...params, (Math.max(1, input.page ?? 1) - 1) * EVENT_PAGE]);
  return { events: rows.map(toCalendarEvent), total: count!.n };
}

// ---- writing ----

/** What a person fills in. Times are a clock reading in `timezone`; the instants are worked out here. */
export type EventInput = {
  calendarId?: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startDay: string;
  startTime: string;
  /** Last day, included. */
  endDay: string;
  endTime: string;
  timezone: string;
  repeat: string | null;
  busy: boolean;
  people: string[];
};
type ReadyEvent = EventTimes & { title: string; description: string; location: string; busy: boolean; people: EventPerson[]; repeatEndsAt: Date | null };

function prepare(input: EventInput): CalResult<{ event: ReadyEvent }> {
  const title = plainLine(input.title, 200);
  if (!title) return calRefuse("Give the event a title.");
  if (!isRealDay(input.startDay) || !isRealDay(input.endDay)) return calRefuse("Choose a start and an end date.");
  if (!isValidTimeZone(input.timezone)) return calRefuse("That time zone is not known.");
  if (!input.allDay && (!isClockTime(input.startTime) || !isClockTime(input.endTime))) return calRefuse("Choose a start and an end time.");
  if (input.endDay < input.startDay) return calRefuse("The event ends before it starts.");
  const startDate = input.allDay ? input.startDay : null;
  const endDate = input.allDay ? addDays(input.endDay, 1) : null;
  const startsAt = instantAt(input.startDay, input.allDay ? "00:00" : input.startTime, input.timezone);
  const endsAt = input.allDay ? startOfDay(endDate!, input.timezone) : instantAt(input.endDay, input.endTime, input.timezone);
  if (endsAt <= startsAt) return calRefuse("The event ends before it starts.");
  if (endsAt.getTime() - startsAt.getTime() > 366 * 86_400_000) return calRefuse("An event can last at most a year.");
  let repeat: string | null = null;
  if (input.repeat) {
    const parsed = parseRepeat(input.repeat);
    if (!parsed.ok) return calRefuse(parsed.error);
    if (parsed.rule.until && parsed.rule.until.slice(0, 10) < input.startDay) return calRefuse("The repeat ends before the event starts.");
    repeat = formatRepeat(parsed.rule);
  }
  if (input.people.length > 100) return calRefuse("An event can list up to 100 people.");
  const people = new Map<string, EventPerson>();
  for (const entry of input.people) {
    const email = plainAddress(entry);
    if (!email) return calRefuse(`“${plainLine(entry, 80)}” is not an email address.`);
    people.set(email, { email, name: "", organizer: false });
  }
  const times: EventTimes = { allDay: input.allDay, startsAt, endsAt, startDate, endDate, timezone: input.timezone, repeat, exdates: [] };
  return { ok: true, event: { ...times, title, description: plainText(input.description, 10_000), location: plainLine(input.location, 300), busy: input.busy, people: [...people.values()], repeatEndsAt: repeat ? repeatEnds(times) : null } };
}

export type NewEventRow = ReadyEvent & { uid?: string; tentative?: boolean; source: CalendarEvent["source"]; importId?: string; seriesId?: string; occurrenceKey?: string };
/** The one place an event row is written. Returns null when the calendar already has this uid (and occurrence). */
export async function insertEvent(tx: Queryable, accountId: string, calendarId: string, event: NewEventRow): Promise<string | null> {
  const id = `evt_${randomUUID()}`;
  const [made] = await tx.query(
    `insert into calendar_events (id, mail_account_id, calendar_id, uid, title, description, location, all_day, starts_at, ends_at, start_date, end_date, timezone, repeat_rule, repeat_ends_at, exdates, busy, tentative, source, import_id, series_id, occurrence_key)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) on conflict do nothing returning id`,
    [id, accountId, calendarId, event.uid || `${id}@inbox-app`, event.title, event.description, event.location, event.allDay, event.startsAt, event.endsAt, event.startDate, event.endDate, event.timezone, event.repeat, event.repeatEndsAt,
      event.exdates, event.busy, event.tentative ?? false, event.source, event.importId ?? null, event.seriesId ?? null, event.occurrenceKey ?? null],
  );
  if (!made) return null;
  await savePeople(tx, id, event.people);
  return id;
}
async function savePeople(tx: Queryable, eventId: string, people: EventPerson[]): Promise<void> {
  // A name that came with an import is kept when the same address stays on the list.
  await tx.query("delete from calendar_event_people where event_id = $1 and not (email = any($2))", [eventId, people.map((person) => person.email)]);
  for (const person of people) await tx.query("insert into calendar_event_people (event_id, email, name, organizer) values ($1, $2, $3, $4) on conflict do nothing", [eventId, person.email, person.name, person.organizer]);
}

/** The calendar to write to: the one asked for when it can be written, else the default. */
async function writable(tx: Queryable, accountId: string, calendarId: string | undefined): Promise<CalResult<{ id: string }>> {
  if (!calendarId) return { ok: true, id: await defaultCalendarId(tx, accountId) };
  const calendar = await getCalendar(tx, accountId, calendarId);
  if (!calendar) return calRefuse("That calendar was not found.");
  return calendar.readOnly ? calRefuse("That is an outside calendar. This app only reads it.") : { ok: true, id: calendar.id };
}

export async function createCalendarEvent(db: Db, accountId: string, input: EventInput, source: "person" | "sample" = "person"): Promise<CalResult<{ id: string }>> {
  const ready = prepare(input);
  if (!ready.ok) return ready;
  return db.tx(async (tx) => {
    const calendar = await writable(tx, accountId, input.calendarId);
    if (!calendar.ok) return calendar;
    return { ok: true as const, id: (await insertEvent(tx, accountId, calendar.id, { ...ready.event, source }))! };
  });
}

async function lockEvent(tx: Queryable, accountId: string, id: string): Promise<CalResult<{ event: CalendarEvent }>> {
  await tx.query("select id from calendar_events where id = $1 and mail_account_id = $2 for update", [id, accountId]);
  const event = await getCalendarEvent(tx, accountId, id);
  if (!event) return calRefuse("That event was not found.");
  if (event.readOnly) return calRefuse("This event is in an outside calendar. Change it there.");
  if (event.bookingId) return calRefuse("Someone booked this time. Move or cancel the booking instead, so they are told.");
  return { ok: true, event };
}

/**
 * Change an event. With `occurrence`, only that date of a series changes: it
 * becomes an event of its own that stands in for the original. Changing the
 * times or the repeat of a whole series drops changes made to single dates,
 * because those dates may no longer be part of it.
 */
export async function updateCalendarEvent(db: Db, accountId: string, id: string, input: EventInput, occurrence?: string): Promise<CalResult<{ id: string }>> {
  const ready = prepare(occurrence ? { ...input, repeat: null } : input);
  if (!ready.ok) return ready;
  return db.tx(async (tx) => {
    const locked = await lockEvent(tx, accountId, id);
    if (!locked.ok) return locked;
    const old = locked.event;
    const next = ready.event;
    const calendar = await writable(tx, accountId, input.calendarId ?? old.calendarId);
    if (!calendar.ok) return calendar;
    if (occurrence) {
      const { timezone } = await getCalendarSettings(tx, accountId);
      if (!old.repeat || !findOccurrence(old, occurrence, timezone)) return calRefuse("That date is not part of this event any more.");
      // A date that was already changed on its own is changed there.
      const made = await insertEvent(tx, accountId, old.calendarId, { ...next, uid: old.uid, source: old.source, seriesId: old.id, occurrenceKey: occurrence });
      return made ? { ok: true as const, id: made } : calRefuse("That date was already changed on its own. Open it from the calendar.");
    }
    if (old.seriesId && next.repeat) return calRefuse("One date of a series cannot repeat. Change the series instead.");
    if (old.seriesId && calendar.id !== old.calendarId) return calRefuse("One date of a series stays in the calendar of the series.");
    const sameTimes = old.repeat === next.repeat && old.allDay === next.allDay && old.startsAt.getTime() === next.startsAt.getTime() && old.startDate === next.startDate && old.timezone === next.timezone;
    if (!sameTimes) await tx.query("delete from calendar_events where series_id = $1", [id]);
    else if (calendar.id !== old.calendarId) await tx.query("update calendar_events set calendar_id = $2 where series_id = $1", [id, calendar.id]);
    await tx.query(
      `update calendar_events set calendar_id = $3, title = $4, description = $5, location = $6, all_day = $7, starts_at = $8, ends_at = $9, start_date = $10, end_date = $11, timezone = $12, repeat_rule = $13, repeat_ends_at = $14,
         exdates = $15, busy = $16, updated_at = now() where id = $1 and mail_account_id = $2`,
      [id, accountId, calendar.id, next.title, next.description, next.location, next.allDay, next.startsAt, next.endsAt, next.startDate, next.endDate, next.timezone, next.repeat, next.repeatEndsAt, sameTimes ? old.exdates : [], next.busy],
    );
    const kept = (await listEventPeople(tx, [id])).get(id) ?? [];
    await savePeople(tx, id, next.people.map((person) => kept.find((entry) => entry.email === person.email) ?? person));
    return { ok: true as const, id };
  });
}

export type DeleteScope = "one" | "following" | "all";
/** Delete an event, one date of a series, or a date and everything after it. */
export async function deleteCalendarEvent(db: Db, accountId: string, id: string, scope: DeleteScope = "all", occurrence?: string): Promise<CalResult> {
  return db.tx(async (tx) => {
    const locked = await lockEvent(tx, accountId, id);
    if (!locked.ok) return locked;
    const { event } = locked;
    if (event.seriesId) {
      // The original must not come back when its stand-in goes.
      await tx.query("update calendar_events set exdates = array_append(exdates, $2), updated_at = now() where id = $1 and not ($2 = any(exdates))", [event.seriesId, event.occurrenceKey]);
    } else if (scope !== "all" && event.repeat) {
      const { timezone } = await getCalendarSettings(tx, accountId);
      const found = occurrence ? findOccurrence(event, occurrence, timezone) : null;
      if (!found) return calRefuse("That date is not part of this event any more.");
      if (scope === "one") {
        await tx.query("update calendar_events set exdates = array_append(exdates, $2), updated_at = now() where id = $1", [id, found.key]);
        return { ok: true as const };
      }
      const isFirst = event.allDay ? found.startDate === event.startDate : found.start.getTime() === event.startsAt.getTime();
      if (!isFirst) {
        const parsed = parseRepeat(event.repeat);
        if (!parsed.ok) return calRefuse(parsed.error);
        const { count: _count, ...rule } = parsed.rule;
        const until = event.allDay ? addDays(found.startDate!, -1) : new Date(found.start.getTime() - 1000).toISOString();
        const repeat = formatRepeat({ ...rule, until });
        await tx.query("update calendar_events set repeat_rule = $2, repeat_ends_at = $3, updated_at = now() where id = $1", [id, repeat, repeatEnds({ ...event, repeat })]);
        await tx.query("delete from calendar_events where series_id = $1 and (case when length(occurrence_key) = 10 then occurrence_key >= $2 else occurrence_key::timestamptz >= $3 end)", [id, found.key.slice(0, 10), found.start]);
        return { ok: true as const };
      }
    }
    await tx.query("delete from calendar_events where id = $1 and mail_account_id = $2", [id, accountId]);
    return { ok: true as const };
  });
}

/** An event as the form shows it: clock readings in its own zone. With an occurrence, that date's times. */
export function eventToInput(event: CalendarEvent, people: EventPerson[], one: Occurrence | null): EventInput {
  const start = wallParts(one?.start ?? event.startsAt, event.timezone);
  const end = wallParts(one?.end ?? event.endsAt, event.timezone);
  const startDate = one?.startDate ?? event.startDate;
  const endDate = one?.endDate ?? event.endDate;
  return {
    calendarId: event.calendarId, title: event.title, description: event.description, location: event.location, allDay: event.allDay, startDay: startDate ?? start.day, startTime: event.allDay ? "09:00" : start.time,
    endDay: endDate ? addDays(endDate, -1) : end.day, endTime: event.allDay ? "10:00" : end.time, timezone: event.timezone, repeat: one ? null : event.repeat, busy: event.busy, people: people.map((person) => person.email),
  };
}
