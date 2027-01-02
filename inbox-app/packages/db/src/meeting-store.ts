import { randomUUID } from "node:crypto";
import { addDays, eventMeetingRef, instantAt, isClockTime, isRealDay, MEETING_LIMITS, occurrences, parseMeetingRef, plainAddress, plainLine, startOfDay, wallParts, type Occurrence } from "@app/core";
import { EVENT_SELECT, listEventPeople, listOccurrences, toCalendarEvent, type CalendarEvent } from "./calendar-events";
import { calRefuse, getCalendarSettings, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";

/**
 * Meetings: calendar events with people in them, and records typed by hand.
 *
 * An event has no row here until something is written for it, so reading never
 * writes. A row remembers its event and which date of it. When the event is
 * changed in a way that leaves no such date, or is deleted, the row stays with
 * the title, time and people it had: nobody's notes go with a calendar event.
 */

export type MeetingWho = { email: string; name: string };
export type MeetingState =
  /** The event is there, or it was typed by hand. */
  | "live"
  /** The event is there, on the same day at another time. */
  | "moved"
  /** The event, or this date of it, is not in the calendar any more. */
  | "gone";
export type MeetingRow = {
  id: string; origin: "calendar" | "own"; eventId: string | null; key: string; seriesRef: string | null; title: string; location: string; allDay: boolean;
  start: Date; end: Date; startDate: string | null; endDate: string | null; people: MeetingWho[]; notes: number; agenda: number; decisions: number; openActions: number; actions: number; briefed: boolean; recorded: boolean; record: boolean | null;
};
export type Meeting = {
  /** What to put in an address. */
  ref: string;
  /** Null until something is written for it. */
  id: string | null;
  origin: "calendar" | "own";
  state: MeetingState;
  title: string;
  location: string;
  allDay: boolean;
  start: Date;
  end: Date;
  startDate: string | null;
  /** Exclusive, as in the calendar. */
  endDate: string | null;
  /** Everyone but the mailbox's owner. */
  people: MeetingWho[];
  /** To open it in the calendar: the event's own id, and which date. Null when there is none. */
  event: { id: string; on: string | null; description: string } | null;
  /** The repeating event it belongs or belonged to. */
  seriesRef: string | null;
  counts: { notes: number; agenda: number; decisions: number; actions: number; openActions: number; briefed: boolean; recorded: boolean };
  /** Chosen by hand for this one: offer to record it when it starts, or not. Null: as the settings say. */
  record: boolean | null;
};

const ROW = `select m.*, to_char(m.start_date, 'YYYY-MM-DD') as start_day, to_char(m.end_date, 'YYYY-MM-DD') as end_day,
    coalesce((select json_agg(json_build_object('email', p.email, 'name', p.name) order by p.email) from meeting_people p where p.meeting_id = m.id), '[]') as people,
    (select count(*)::int from meeting_notes n where n.meeting_id = m.id and n.deleted_at is null) as notes,
    (select count(*)::int from meeting_agenda_items i where i.meeting_id = m.id) as agenda,
    (select count(*)::int from meeting_decisions d where d.meeting_id = m.id) as decisions,
    (select count(*)::int from meeting_actions a where a.meeting_id = m.id) as actions,
    (select count(*)::int from meeting_actions a where a.meeting_id = m.id and a.done_at is null) as open_actions,
    exists (select 1 from meeting_briefs b where b.meeting_id = m.id and b.status = 'done') as briefed,
    exists (select 1 from meeting_recordings r where r.meeting_id = m.id) as recorded
  from meetings m`;
const toRow = (row: any): MeetingRow => ({
  id: row.id, origin: row.origin, eventId: row.event_id, key: row.occurrence_key, seriesRef: row.series_ref, title: row.title, location: row.location, allDay: row.all_day, start: row.starts_at, end: row.ends_at,
  startDate: row.start_day, endDate: row.end_day, people: row.people, notes: row.notes, agenda: row.agenda, decisions: row.decisions, actions: row.actions, openActions: row.open_actions, briefed: row.briefed, recorded: row.recorded, record: row.record,
});

type Family = { event: CalendarEvent; changed: CalendarEvent[] };
type Found = { event: CalendarEvent; one: Occurrence; key: string };

async function loadFamilies(db: Queryable, accountId: string, ids: string[]): Promise<Map<string, Family>> {
  const families = new Map<string, Family>();
  if (ids.length === 0) return families;
  const events = (await db.query(`${EVENT_SELECT} where e.mail_account_id = $1 and (e.id = any($2) or e.series_id = any($2)) order by e.starts_at, e.id`, [accountId, ids])).map(toCalendarEvent);
  for (const event of events) if (!event.seriesId) families.set(event.id, { event, changed: [] });
  for (const event of events) if (event.seriesId) families.get(event.seriesId)?.changed.push(event);
  return families;
}
/** The dates of an event that fall on one day, with the ones changed on their own standing in for the originals. */
function datesOn(family: Family, day: string, zone: string): Found[] {
  const [from, to] = [startOfDay(day, zone), startOfDay(addDays(day, 1), zone)];
  const { event, changed } = family;
  const times = event.repeat ? { ...event, exdates: [...event.exdates, ...changed.map((one) => one.occurrenceKey!)] } : event;
  const starts = (one: Occurrence) => (one.startDate ?? wallParts(one.start, zone).day) === day;
  return [
    ...occurrences(times, from, to, zone, 50).filter(starts).map((one) => ({ event, one, key: event.repeat ? one.key : "" })),
    ...changed.flatMap((other) => occurrences(other, from, to, zone, 5).filter(starts).map((one) => ({ event: other, one, key: other.occurrenceKey! }))),
  ];
}
function dateOf(family: Family, key: string, zone: string): Found | null {
  const { event, changed } = family;
  const single = (own: CalendarEvent): Occurrence => ({ key: "", start: own.allDay && own.startDate ? startOfDay(own.startDate, zone) : own.startsAt, end: own.allDay && own.endDate ? startOfDay(own.endDate, zone) : own.endsAt, startDate: own.startDate, endDate: own.endDate });
  if (!event.repeat) return key === "" ? { event, one: single(event), key } : null;
  if (key === "") return null;
  const other = changed.find((one) => one.occurrenceKey === key);
  if (other) return { event: other, one: single(other), key };
  const day = isRealDay(key) ? key : wallParts(new Date(key), zone).day;
  return datesOn(family, day, zone).find((found) => found.key === key && found.event.id === event.id) ?? null;
}
const dayOf = (row: Pick<MeetingRow, "startDate" | "start">, zone: string) => row.startDate ?? wallParts(row.start, zone).day;

type Resolved = { row: MeetingRow; state: MeetingState; found: Found | null };
/** Where each row's event is now. */
async function resolve(db: Queryable, accountId: string, rows: MeetingRow[], zone: string): Promise<Resolved[]> {
  const ids = [...new Set(rows.flatMap((row) => (row.eventId ? [row.eventId] : [])))];
  const families = await loadFamilies(db, accountId, ids);
  const out: Resolved[] = rows.map((row) => {
    if (row.origin === "own") return { row, state: "live", found: null };
    const family = row.eventId ? families.get(row.eventId) : undefined;
    const found = family ? dateOf(family, row.key, zone) : null;
    return { row, state: found ? "live" : "gone", found };
  });
  const lost = out.filter((one) => one.state === "gone" && one.row.eventId && families.has(one.row.eventId));
  if (lost.length === 0) return out;
  // The time of a repeating event was changed: its dates have new keys. The one on the same day is taken, if there is just one and nothing hangs on it yet.
  const taken = new Set((await db.query<{ event_id: string; occurrence_key: string }>("select event_id, occurrence_key from meetings where mail_account_id = $1 and event_id = any($2)", [accountId, ids])).map((row) => `${row.event_id} ${row.occurrence_key}`));
  for (const one of lost) {
    const day = dayOf(one.row, zone);
    const [only, ...more] = datesOn(families.get(one.row.eventId!)!, day, zone);
    if (!only || more.length > 0 || taken.has(`${one.row.eventId} ${only.key}`)) continue;
    if (lost.some((other) => other !== one && other.row.eventId === one.row.eventId && dayOf(other.row, zone) === day)) continue;
    one.state = "moved";
    one.found = only;
  }
  return out;
}

const NO_COUNTS = { notes: 0, agenda: 0, decisions: 0, actions: 0, openActions: 0, briefed: false, recorded: false };
const countsOf = (row: MeetingRow) => ({ notes: row.notes, agenda: row.agenda, decisions: row.decisions, actions: row.actions, openActions: row.openActions, briefed: row.briefed, recorded: row.recorded });
const canonical = (event: CalendarEvent, one: Occurrence) => ({ eventId: event.seriesId ?? event.id, key: event.seriesId ? event.occurrenceKey! : event.repeat ? one.key : "" });

function fromEvent(found: Found, people: MeetingWho[], row: MeetingRow | null, state: MeetingState): Meeting {
  const { event, one } = found;
  const eventId = event.seriesId ?? event.id;
  return {
    ref: row?.id ?? eventMeetingRef(eventId, found.key), id: row?.id ?? null, origin: "calendar", state, title: event.title, location: event.location, allDay: event.allDay, start: one.start, end: one.end, startDate: one.startDate, endDate: one.endDate,
    people, event: { id: event.id, on: event.repeat ? one.key : null, description: event.description }, seriesRef: event.seriesId ?? (event.repeat ? event.id : (row?.seriesRef ?? null)), counts: row ? countsOf(row) : NO_COUNTS, record: row?.record ?? null,
  };
}
const fromRow = (row: MeetingRow, state: MeetingState, owner: string): Meeting => ({
  ref: row.id, id: row.id, origin: row.origin, state, title: row.title, location: row.location, allDay: row.allDay, start: row.start, end: row.end, startDate: row.startDate, endDate: row.endDate,
  people: row.people.filter((person) => person.email !== owner), event: null, seriesRef: row.seriesRef, counts: countsOf(row), record: row.record,
});
async function ownerOf(db: Queryable, accountId: string): Promise<string> {
  return (await db.query<{ email: string }>("select lower(email) as email from mail_accounts where id = $1", [accountId]))[0]?.email ?? "";
}
async function peopleOf(db: Queryable, eventIds: string[], owner: string): Promise<Map<string, MeetingWho[]>> {
  const all = await listEventPeople(db, [...new Set(eventIds)]);
  return new Map([...all].map(([id, people]) => [id, people.map(({ email, name }) => ({ email: email.toLowerCase(), name })).filter((person) => person.email !== owner)]));
}
async function assemble(db: Queryable, accountId: string, resolved: Resolved[]): Promise<Meeting[]> {
  const owner = await ownerOf(db, accountId);
  const people = await peopleOf(db, resolved.flatMap((one) => (one.found ? [one.found.event.id] : [])), owner);
  return resolved.map(({ row, state, found }) => (found ? fromEvent(found, people.get(found.event.id) ?? [], row, state) : fromRow(row, state, owner)));
}

/** One meeting by the name in its address. Null for one that does not exist or is somebody else's. */
export async function getMeeting(db: Queryable, accountId: string, ref: string): Promise<Meeting | null> {
  const parsed = parseMeetingRef(ref);
  if (!parsed) return null;
  const { timezone: zone } = await getCalendarSettings(db, accountId);
  if (parsed.kind === "meeting") {
    const rows = (await db.query(`${ROW} where m.mail_account_id = $1 and m.id = $2`, [accountId, parsed.id])).map(toRow);
    return (await assemble(db, accountId, await resolve(db, accountId, rows, zone)))[0] ?? null;
  }
  const event = (await db.query(`${EVENT_SELECT} where e.mail_account_id = $1 and e.id = $2`, [accountId, parsed.eventId])).map(toCalendarEvent)[0];
  if (!event) return null;
  // A date that was changed on its own is an event with an id of its own; it is still that date of its series.
  const [eventId, key] = event.seriesId ? [event.seriesId, event.occurrenceKey!] : [event.id, parsed.key];
  const rows = (await db.query(`${ROW} where m.mail_account_id = $1 and m.event_id = $2`, [accountId, eventId])).map(toRow);
  const exact = rows.find((row) => row.key === key);
  if (exact) return (await assemble(db, accountId, await resolve(db, accountId, [exact], zone)))[0] ?? null;
  const found = dateOf((await loadFamilies(db, accountId, [eventId])).get(eventId)!, key, zone);
  if (!found) return null;
  const moved = (await resolve(db, accountId, rows, zone)).find((one) => one.state === "moved" && one.found!.key === key);
  if (moved) return (await assemble(db, accountId, [moved]))[0]!;
  return fromEvent(found, (await peopleOf(db, [found.event.id], await ownerOf(db, accountId))).get(found.event.id) ?? [], null, "live");
}

/** How far lists of past and coming meetings look, in days. */
export const MEETING_REACH = { back: 730, ahead: 365 } as const;

/**
 * Meetings between two moments in time order: events with someone else in
 * them, anything something was written for, and records typed by hand.
 */
export async function listMeetings(db: Queryable, accountId: string, input: { from: Date; to: Date }): Promise<Meeting[]> {
  const { timezone: zone } = await getCalendarSettings(db, accountId);
  const owner = await ownerOf(db, accountId);
  const all = await listOccurrences(db, accountId, { from: input.from, to: input.to, zone });
  const rows = (await db.query(`${ROW} where m.mail_account_id = $1 and (m.event_id = any($2) or (m.starts_at < $4 and m.ends_at > $3))`, [accountId, [...new Set(all.map(({ event }) => event.seriesId ?? event.id))], input.from, input.to])).map(toRow);
  const resolved = await resolve(db, accountId, rows, zone);
  const written = new Set(resolved.flatMap((one) => (one.found ? [`${one.row.eventId} ${one.found.key}`] : [])));
  const people = await peopleOf(db, all.map(({ event }) => event.id), owner);
  const plain = all.flatMap(({ event, ...one }) => {
    const { eventId, key } = canonical(event, one);
    const who = people.get(event.id) ?? [];
    return who.length === 0 || written.has(`${eventId} ${key}`) ? [] : [fromEvent({ event, one, key }, who, null, "live")];
  });
  const mine = (await assemble(db, accountId, resolved)).filter((meeting) => meeting.start < input.to && meeting.end > input.from);
  return [...plain, ...mine].sort((a, b) => a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title) || a.ref.localeCompare(b.ref));
}
/** Everything within reach of today, for lists by person and by series. */
export function meetingsInReach(db: Queryable, accountId: string, now = new Date()): Promise<Meeting[]> {
  return listMeetings(db, accountId, { from: new Date(now.getTime() - MEETING_REACH.back * 86_400_000), to: new Date(now.getTime() + MEETING_REACH.ahead * 86_400_000) });
}
/** Meetings by row id, whatever their date. */
export async function meetingsById(db: Queryable, accountId: string, ids: string[]): Promise<Map<string, Meeting>> {
  const { timezone: zone } = await getCalendarSettings(db, accountId);
  const rows = (await db.query(`${ROW} where m.mail_account_id = $1 and m.id = any($2)`, [accountId, ids])).map(toRow);
  return new Map((await assemble(db, accountId, await resolve(db, accountId, rows, zone))).map((meeting) => [meeting.id!, meeting]));
}

// ---- writing ----

export const MEETING_NOT_FOUND = "That meeting was not found.";

async function savePeople(tx: Queryable, id: string, people: MeetingWho[]): Promise<void> {
  await tx.query("delete from meeting_people where meeting_id = $1", [id]);
  for (const person of people) await tx.query("insert into meeting_people (meeting_id, email, name) values ($1, $2, $3) on conflict do nothing", [id, person.email, person.name]);
}

/**
 * The row to write to, made if there is none. Also brings the copy of the
 * event's title, time and people up to date, and follows an event that moved.
 * Call inside a transaction.
 */
export async function ensureMeeting(tx: Queryable, accountId: string, ref: string): Promise<Meeting | null> {
  const parsed = parseMeetingRef(ref);
  if (!parsed) return null;
  // Two people writing the first note for one event at once must end up with one meeting.
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`meetings ${accountId}`]);
  const meeting = await getMeeting(tx, accountId, ref);
  if (!meeting || !meeting.event) return meeting;
  const key = await canonicalKey(tx, accountId, meeting);
  const id = meeting.id ?? `mtg_${randomUUID()}`;
  await tx.query(
    `insert into meetings (id, mail_account_id, origin, event_id, occurrence_key, series_ref, title, location, all_day, starts_at, ends_at, start_date, end_date)
     values ($1, $2, 'calendar', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     on conflict (id) do update set occurrence_key = excluded.occurrence_key, series_ref = excluded.series_ref, title = excluded.title, location = excluded.location, all_day = excluded.all_day,
       starts_at = excluded.starts_at, ends_at = excluded.ends_at, start_date = excluded.start_date, end_date = excluded.end_date, updated_at = now()`,
    [id, accountId, key.eventId, key.key, meeting.seriesRef, meeting.title, meeting.location, meeting.allDay, meeting.start, meeting.end, meeting.startDate, meeting.endDate],
  );
  await savePeople(tx, id, meeting.people);
  return { ...meeting, id, ref: id, state: "live" };
}
async function canonicalKey(tx: Queryable, accountId: string, meeting: Meeting): Promise<{ eventId: string; key: string }> {
  const event = (await tx.query(`${EVENT_SELECT} where e.mail_account_id = $1 and e.id = $2`, [accountId, meeting.event!.id])).map(toCalendarEvent)[0]!;
  return { eventId: event.seriesId ?? event.id, key: event.seriesId ? event.occurrenceKey! : (meeting.event!.on ?? "") };
}

/** A meeting typed by hand. Times are a clock reading in the account's time zone. */
export type OwnMeetingInput = { title: string; day: string; startTime: string; endTime: string; location: string; people: string[] };
function prepareOwn(input: OwnMeetingInput, zone: string): CalResult<{ title: string; location: string; start: Date; end: Date; people: string[] }> {
  const title = plainLine(input.title, MEETING_LIMITS.title);
  if (!title) return calRefuse("Give the meeting a title.");
  if (!isRealDay(input.day)) return calRefuse("Choose a date.");
  if (!isClockTime(input.startTime) || !isClockTime(input.endTime)) return calRefuse("Choose a start and an end time.");
  const start = instantAt(input.day, input.startTime, zone);
  const end = instantAt(input.day, input.endTime, zone);
  if (end <= start) return calRefuse("The meeting ends before it starts.");
  if (input.people.length > MEETING_LIMITS.people) return calRefuse(`A meeting can have up to ${MEETING_LIMITS.people} people.`);
  const people: string[] = [];
  for (const typed of input.people) {
    const address = plainAddress(typed);
    if (!address) return calRefuse(`“${plainLine(typed, 80)}” is not an email address.`);
    if (!people.includes(address)) people.push(address);
  }
  return { ok: true, title, location: plainLine(input.location, 300), start, end, people };
}

export async function createOwnMeeting(db: Db, accountId: string, input: OwnMeetingInput): Promise<CalResult<{ id: string }>> {
  const { timezone } = await getCalendarSettings(db, accountId);
  const ready = prepareOwn(input, timezone);
  if (!ready.ok) return ready;
  return db.tx(async (tx) => {
    const id = `mtg_${randomUUID()}`;
    await tx.query("insert into meetings (id, mail_account_id, origin, title, location, starts_at, ends_at) values ($1, $2, 'own', $3, $4, $5, $6)", [id, accountId, ready.title, ready.location, ready.start, ready.end]);
    await savePeople(tx, id, ready.people.map((email) => ({ email, name: "" })));
    return { ok: true as const, id };
  });
}
/** Change a meeting typed by hand. One from the calendar is changed there. */
export async function updateOwnMeeting(db: Db, accountId: string, id: string, input: OwnMeetingInput): Promise<CalResult> {
  const { timezone } = await getCalendarSettings(db, accountId);
  return db.tx(async (tx) => {
    const [row] = await tx.query("select origin from meetings where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return calRefuse(MEETING_NOT_FOUND);
    if (row.origin !== "own") return calRefuse("This meeting comes from the calendar. Change the event there.");
    const ready = prepareOwn(input, timezone);
    if (!ready.ok) return ready;
    const names = new Map((await tx.query("select email, name from meeting_people where meeting_id = $1", [id])).map((person) => [person.email, person.name]));
    await tx.query("update meetings set title = $2, location = $3, starts_at = $4, ends_at = $5, updated_at = now() where id = $1", [id, ready.title, ready.location, ready.start, ready.end]);
    await savePeople(tx, id, ready.people.map((email) => ({ email, name: names.get(email) ?? "" })));
    return { ok: true as const };
  });
}
/** Delete a meeting typed by hand, or what is left of one whose event is gone, with everything written for it. */
export async function deleteMeeting(db: Db, accountId: string, id: string): Promise<CalResult> {
  return db.tx(async (tx) => {
    const meeting = id.startsWith("mtg_") ? await getMeeting(tx, accountId, id) : null;
    if (!meeting) return calRefuse(MEETING_NOT_FOUND);
    if (meeting.event) return calRefuse("This meeting is in your calendar. Delete single notes here, or the event in the calendar.");
    await tx.query("delete from meetings where id = $1 and mail_account_id = $2", [id, accountId]);
    return { ok: true as const };
  });
}

/** Move everything written for one meeting to another one, for when its event was deleted and made again. */
export async function attachMeeting(db: Db, accountId: string, fromId: string, toRef: string): Promise<CalResult<{ ref: string }>> {
  return db.tx(async (tx) => {
    const target = await ensureMeeting(tx, accountId, toRef);
    const [from] = await tx.query("select id from meetings where id = $1 and mail_account_id = $2 for update", [fromId, accountId]);
    if (!target || !from) return calRefuse(MEETING_NOT_FOUND);
    if (target.id === fromId) return calRefuse("Choose another meeting.");
    await tx.query("update meeting_agenda_items set position = position + (select coalesce(max(position), -1) + 1 from meeting_agenda_items where meeting_id = $2) where meeting_id = $1", [fromId, target.id]);
    // Preparations stay behind: they were written for the people of the other meeting. The rest moves.
    for (const table of ["meeting_agenda_items", "meeting_notes", "meeting_decisions", "meeting_actions", "meeting_followups", "meeting_recordings"]) await tx.query(`update ${table} set meeting_id = $2 where meeting_id = $1`, [fromId, target.id]);
    // Only one notetaker may be on its way to a meeting. A second one goes with the row it belonged to, and is called off.
    await tx.query("update notetaker_visits v set meeting_id = $2 where v.meeting_id = $1 and (v.state in ('done', 'missed', 'cancelled') or not exists (select 1 from notetaker_visits o where o.meeting_id = $2 and o.state not in ('done', 'missed', 'cancelled')))", [fromId, target.id]);
    await tx.query("delete from meetings where id = $1", [fromId]);
    return { ok: true as const, ref: target.id! };
  });
}
