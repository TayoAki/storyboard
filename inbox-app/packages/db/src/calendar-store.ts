import { randomUUID } from "node:crypto";
import { DEFAULT_WEEK_HOURS, hoursProblem, isRealDay, plainLine, sortedRanges, weekHoursProblem, type HourRange, type WeekHours } from "@app/core";
import type { Db, Queryable } from "./db";
import { getAccountSettings, isValidTimezone, updateAccountSettings } from "./settings";

/** Calendars, working hours and days off. Every function takes the account and touches nothing else. */

export type CalResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export const calRefuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

export const CALENDAR_COLORS = 6;
export const MAX_CALENDARS = 30;

export type CalendarRow = {
  id: string;
  name: string;
  color: number;
  isDefault: boolean;
  visible: boolean;
  countsBusy: boolean;
  /** An outside calendar's copy: read here, never changed here. */
  readOnly: boolean;
  connectionId: string | null;
  connectionLabel: string | null;
  events: number;
  createdAt: Date;
};
const toCalendar = (row: any): CalendarRow => ({
  id: row.id, name: row.name, color: row.color, isDefault: row.is_default, visible: row.visible, countsBusy: row.counts_busy,
  readOnly: row.connection_id !== null, connectionId: row.connection_id, connectionLabel: row.connection_label, events: row.events, createdAt: row.created_at,
});
const SELECT = `select c.*, x.label as connection_label, (select count(*)::int from calendar_events e where e.calendar_id = c.id) as events
  from calendars c left join calendar_connections x on x.id = c.connection_id`;

export async function listCalendars(db: Queryable, accountId: string): Promise<CalendarRow[]> {
  return (await db.query(`${SELECT} where c.mail_account_id = $1 order by (c.connection_id is not null), c.is_default desc, lower(c.name), c.id`, [accountId])).map(toCalendar);
}
export async function getCalendar(db: Queryable, accountId: string, id: string): Promise<CalendarRow | null> {
  const [row] = await db.query(`${SELECT} where c.mail_account_id = $1 and c.id = $2`, [accountId, id]);
  return row ? toCalendar(row) : null;
}

/** The calendar new events go to. Made on first use, so nobody has to set anything up. */
export async function defaultCalendarId(tx: Queryable, accountId: string): Promise<string> {
  const find = async () => (await tx.query<{ id: string }>("select id from calendars where mail_account_id = $1 and is_default", [accountId]))[0]?.id;
  const found = await find();
  if (found) return found;
  const [made] = await tx.query<{ id: string }>(
    "insert into calendars (id, mail_account_id, name, is_default) values ($1, $2, 'My calendar', true) on conflict (mail_account_id) where is_default do nothing returning id",
    [`cal_${randomUUID()}`, accountId],
  );
  return made?.id ?? (await find())!;
}

export type CalendarInput = { name: string; color: number; countsBusy: boolean };
function calendarProblem(input: CalendarInput): string | null {
  if (!plainLine(input.name, 80)) return "Give the calendar a name.";
  return Number.isInteger(input.color) && input.color >= 1 && input.color <= CALENDAR_COLORS ? null : "Choose one of the colours.";
}

export async function createCalendar(db: Db, accountId: string, input: CalendarInput): Promise<CalResult<{ id: string }>> {
  const problem = calendarProblem(input);
  if (problem) return calRefuse(problem);
  return db.tx(async (tx) => {
    await defaultCalendarId(tx, accountId);
    const [count] = await tx.query<{ n: number }>("select count(*)::int as n from calendars where mail_account_id = $1", [accountId]);
    if (count!.n >= MAX_CALENDARS) return calRefuse(`You can have up to ${MAX_CALENDARS} calendars.`);
    const id = `cal_${randomUUID()}`;
    await tx.query("insert into calendars (id, mail_account_id, name, color, counts_busy) values ($1, $2, $3, $4, $5)", [id, accountId, plainLine(input.name, 80), input.color, input.countsBusy]);
    return { ok: true as const, id };
  });
}

export async function updateCalendar(db: Db, accountId: string, id: string, patch: Partial<CalendarInput> & { visible?: boolean; isDefault?: true }): Promise<CalResult> {
  return db.tx(async (tx) => {
    const now = await getCalendar(tx, accountId, id);
    if (!now) return calRefuse("That calendar was not found.");
    const next = { ...now, ...patch };
    const problem = calendarProblem(next);
    if (problem) return calRefuse(problem);
    if (patch.isDefault) {
      if (now.readOnly) return calRefuse("New events cannot go to an outside calendar: this app only reads it.");
      await tx.query("update calendars set is_default = false where mail_account_id = $1 and is_default", [accountId]);
      await tx.query("update calendars set is_default = true where id = $1 and mail_account_id = $2", [id, accountId]);
    }
    await tx.query("update calendars set name = $3, color = $4, counts_busy = $5, visible = $6 where id = $1 and mail_account_id = $2", [id, accountId, plainLine(next.name, 80), next.color, next.countsBusy, next.visible]);
    return { ok: true as const };
  });
}

/** Delete a calendar with its events. Refused for the default one, an outside one, and one with bookings still to come. */
export async function deleteCalendar(db: Db, accountId: string, id: string): Promise<CalResult> {
  return db.tx(async (tx) => {
    const calendar = await getCalendar(tx, accountId, id);
    if (!calendar) return calRefuse("That calendar was not found.");
    if (calendar.isDefault) return calRefuse("This is the calendar new events go to. Make another one the default first.");
    if (calendar.readOnly) return calRefuse("This is a copy of an outside calendar. Remove its connection instead.");
    const live = await tx.query("select 1 from bookings b join calendar_events e on e.id = b.event_id where e.calendar_id = $1 and b.status = 'confirmed' and b.ends_at > now() limit 1", [id]);
    if (live.length) return calRefuse("People have booked times in this calendar. Cancel those bookings first, or wait until they are over.");
    await tx.query("delete from calendars where id = $1 and mail_account_id = $2", [id, accountId]);
    return { ok: true as const };
  });
}

// ---- settings and hours ----

export type CalendarSettings = { timezone: string; weekStart: number; defaultMinutes: number; hours: WeekHours };

export async function getCalendarSettings(db: Queryable, accountId: string): Promise<CalendarSettings> {
  // One after the other: inside a transaction there is one connection, which takes one query at a time.
  const account = await getAccountSettings(db, accountId);
  const [row] = await db.query("select * from calendar_settings where mail_account_id = $1", [accountId]);
  return { timezone: isValidTimezone(account.timezone) ? account.timezone : "UTC", weekStart: row?.week_start ?? 1, defaultMinutes: row?.default_minutes ?? 30, hours: row?.hours ?? DEFAULT_WEEK_HOURS };
}

/** The time zone is the account's own setting, shared with the rest of the app. */
export async function updateCalendarSettings(db: Db, accountId: string, patch: Partial<CalendarSettings>): Promise<CalResult> {
  if (patch.timezone !== undefined && !isValidTimezone(patch.timezone)) return calRefuse("That time zone is not known.");
  if (patch.weekStart !== undefined && ![0, 1, 6].includes(patch.weekStart)) return calRefuse("A week starts on Monday, Sunday or Saturday.");
  if (patch.defaultMinutes !== undefined && !(Number.isInteger(patch.defaultMinutes) && patch.defaultMinutes >= 5 && patch.defaultMinutes <= 480)) return calRefuse("The usual length must be from 5 minutes to 8 hours.");
  const problem = patch.hours && weekHoursProblem(patch.hours);
  if (problem) return calRefuse(problem);
  const hours = patch.hours && Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, sortedRanges(patch.hours![String(day)] ?? [])]));
  await db.query(
    `insert into calendar_settings (mail_account_id, week_start, default_minutes, hours) values ($1, coalesce($2, 1), coalesce($3, 30), coalesce($4::jsonb, $5::jsonb))
     on conflict (mail_account_id) do update set week_start = coalesce($2, calendar_settings.week_start), default_minutes = coalesce($3, calendar_settings.default_minutes),
       hours = coalesce($4::jsonb, calendar_settings.hours), updated_at = now()`,
    [accountId, patch.weekStart ?? null, patch.defaultMinutes ?? null, hours ? JSON.stringify(hours) : null, JSON.stringify(DEFAULT_WEEK_HOURS)],
  );
  if (patch.timezone !== undefined) await updateAccountSettings(db, accountId, { timezone: patch.timezone });
  return { ok: true };
}

export type DayHours = { id: string; day: string; hours: HourRange[]; note: string };
export async function listDayHours(db: Queryable, accountId: string, fromDay: string, limit = 400): Promise<DayHours[]> {
  return db.query<DayHours>("select id, to_char(day, 'YYYY-MM-DD') as day, hours, note from calendar_day_hours where mail_account_id = $1 and day >= $2 order by day limit $3", [accountId, fromDay, limit]);
}
export const dayHoursByDay = (rows: readonly DayHours[]): Record<string, HourRange[]> => Object.fromEntries(rows.map((row) => [row.day, row.hours]));

/** Set other hours (or a day off) for a stretch of dates, at most 60 at once. A date already set is replaced. */
export async function setDayHours(db: Db, accountId: string, input: { days: string[]; hours: HourRange[]; note: string }): Promise<CalResult<{ days: number }>> {
  const days = [...new Set(input.days)];
  if (days.length === 0 || days.length > 60 || !days.every(isRealDay)) return calRefuse("Choose from 1 to 60 dates.");
  const problem = hoursProblem(input.hours);
  if (problem) return calRefuse(problem);
  await db.query(
    `insert into calendar_day_hours (id, mail_account_id, day, hours, note) select t.id, $1, t.day::date, $4, $5 from unnest($2::text[], $3::text[]) as t(id, day)
     on conflict (mail_account_id, day) do update set hours = excluded.hours, note = excluded.note`,
    [accountId, days.map(() => `day_${randomUUID()}`), days, JSON.stringify(sortedRanges(input.hours)), plainLine(input.note, 120)],
  );
  return { ok: true, days: days.length };
}
export async function deleteDayHours(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from calendar_day_hours where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length > 0;
}
