import { randomUUID } from "node:crypto";
import { BOOKING_LIMITS, handleProblem, plainLine, plainText, slugProblem, sortedRanges, toSlug, weekHoursProblem, type WeekHours } from "@app/core";
import { currentActor } from "./actor";
import { memberMay } from "./mailboxes";
import { calRefuse, getCalendar, type CalResult } from "./calendar-store";
import type { Db, Queryable } from "./db";

/** The booking page and its booking types, as the host sets them up. */

export type BookingPage = { handle: string; hostName: string; intro: string; enabled: boolean; guestEmailCap: number; tellHost: boolean };
export const toBookingPage = (row: any): BookingPage => ({ handle: row.handle, hostName: row.host_name, intro: row.intro, enabled: row.enabled, guestEmailCap: row.guest_email_cap, tellHost: row.tell_host });

export async function getBookingPage(db: Queryable, accountId: string): Promise<BookingPage | null> {
  const [row] = await db.query("select * from booking_pages where mail_account_id = $1", [accountId]);
  return row ? toBookingPage(row) : null;
}

/** A free address to start from, made from the person's email. */
export async function suggestHandle(db: Queryable, email: string): Promise<string> {
  const base = toSlug(email.split("@")[0] ?? "").slice(0, 32) || "my-page";
  const start = handleProblem(base) ? `${base}-page`.slice(0, 40) : base;
  const taken = new Set((await db.query<{ handle: string }>("select handle from booking_pages where handle like $1", [`${start}%`])).map((row) => row.handle));
  for (let n = 1; n < 1000; n++) {
    const next = n === 1 ? start : `${start}-${n}`;
    if (!taken.has(next)) return next;
  }
  return `${start.slice(0, 30)}-${randomUUID().slice(0, 8)}`;
}

export async function saveBookingPage(db: Queryable, accountId: string, input: BookingPage): Promise<CalResult> {
  const problem = handleProblem(input.handle);
  if (problem) return calRefuse(problem);
  const hostName = plainLine(input.hostName, 80);
  if (!hostName) return calRefuse("Enter the name your guests should see.");
  if (!Number.isInteger(input.guestEmailCap) || input.guestEmailCap < 0 || input.guestEmailCap > 200) return calRefuse("The daily limit must be from 0 to 200.");
  const taken = await db.query("select 1 from booking_pages where handle = $1 and mail_account_id <> $2", [input.handle, accountId]);
  if (taken.length) return calRefuse("That address is taken. Choose another.");
  try {
    await db.query(
      `insert into booking_pages (mail_account_id, handle, host_name, intro, enabled, guest_email_cap, tell_host) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (mail_account_id) do update set handle = $2, host_name = $3, intro = $4, enabled = $5, guest_email_cap = $6, tell_host = $7, updated_at = now()`,
      [accountId, input.handle, hostName, plainText(input.intro, 600), input.enabled, input.guestEmailCap, input.tellHost],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return calRefuse("That address is taken. Choose another.");
    throw error;
  }
  return { ok: true };
}

export type BookingTypeInput = {
  name: string;
  slug: string;
  description: string;
  location: string;
  minutes: number;
  stepMinutes: number;
  bufferBefore: number;
  bufferAfter: number;
  noticeMinutes: number;
  horizonDays: number;
  dailyLimit: number | null;
  hours: WeekHours | null;
  calendarId: string | null;
};
export type BookingType = BookingTypeInput & { id: string; enabled: boolean; position: number; upcoming: number; total: number; createdAt: Date; publishedBy: string | null; /** Whoever published it may no longer send from this mailbox, so guests cannot use it until someone who may saves it or switches it on. */ stopped: boolean };
const toBookingType = (row: any): BookingType => ({
  id: row.id, name: row.name, slug: row.slug, description: row.description, location: row.location, minutes: row.minutes, stepMinutes: row.step_minutes, bufferBefore: row.buffer_before, bufferAfter: row.buffer_after,
  noticeMinutes: row.notice_minutes, horizonDays: row.horizon_days, dailyLimit: row.daily_limit, hours: row.hours, calendarId: row.calendar_id, enabled: row.enabled, position: row.position, upcoming: row.upcoming ?? 0, total: row.total ?? 0, createdAt: row.created_at, publishedBy: row.published_by, stopped: true,
});

/** The person a change made now rests on: whoever is signed in, or the mailbox's owner when the app acts for itself. */
export async function responsibleUser(db: Queryable, accountId: string): Promise<string | null> {
  const actor = currentActor();
  if (actor) return actor.accountId === accountId ? actor.userId : null;
  return (await db.query<{ user_id: string }>("select user_id from mail_accounts where id = $1", [accountId]))[0]?.user_id ?? null;
}
/** Whether someone may still send email from this mailbox. Nobody may not. */
export const maySendFor = async (db: Queryable, accountId: string, userId: string | null): Promise<boolean> => userId !== null && memberMay(db, userId, accountId, "send");

/** Booking types from their rows, each with whether its publisher still stands behind it. */
export async function bookingTypesFrom(db: Queryable, accountId: string, rows: any[]): Promise<BookingType[]> {
  const may = new Map<string | null, boolean>();
  for (const { published_by } of rows) if (!may.has(published_by)) may.set(published_by, await maySendFor(db, accountId, published_by));
  return rows.map((row) => ({ ...toBookingType(row), stopped: !may.get(row.published_by) }));
}
const TYPE_SELECT = `select t.*, (select count(*)::int from bookings b where b.booking_type_id = t.id and b.status = 'confirmed' and b.ends_at > now()) as upcoming,
  (select count(*)::int from bookings b where b.booking_type_id = t.id) as total from booking_types t`;

export async function listBookingTypes(db: Queryable, accountId: string): Promise<BookingType[]> {
  return bookingTypesFrom(db, accountId, await db.query(`${TYPE_SELECT} where t.mail_account_id = $1 order by t.position, t.created_at, t.id`, [accountId]));
}
export async function getBookingType(db: Queryable, accountId: string, id: string): Promise<BookingType | null> {
  return (await bookingTypesFrom(db, accountId, await db.query(`${TYPE_SELECT} where t.mail_account_id = $1 and t.id = $2`, [accountId, id])))[0] ?? null;
}

const within = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
export function bookingTypeProblem(input: BookingTypeInput): string | null {
  if (!plainLine(input.name, 80)) return "Give the booking type a name.";
  const slug = slugProblem(input.slug);
  if (slug) return `Address: ${slug}`;
  if (!within(input.minutes, BOOKING_LIMITS.minMinutes, BOOKING_LIMITS.maxMinutes)) return "The length must be from 5 minutes to 8 hours.";
  if (!within(input.stepMinutes, 5, 480)) return "Start times must be 5 minutes to 8 hours apart.";
  if (!within(input.bufferBefore, 0, BOOKING_LIMITS.maxBuffer) || !within(input.bufferAfter, 0, BOOKING_LIMITS.maxBuffer)) return "Free time around a booking can be at most 4 hours.";
  if (!within(input.noticeMinutes, 0, BOOKING_LIMITS.maxNotice)) return "The notice can be at most 60 days.";
  if (!within(input.horizonDays, 1, BOOKING_LIMITS.maxHorizonDays)) return "People can book from 1 to 365 days ahead.";
  if (input.dailyLimit !== null && !within(input.dailyLimit, 1, 50)) return "The daily limit must be from 1 to 50.";
  return input.hours ? weekHoursProblem(input.hours) : null;
}

export async function saveBookingType(db: Db, accountId: string, input: BookingTypeInput, id?: string): Promise<CalResult<{ id: string }>> {
  const problem = bookingTypeProblem(input);
  if (problem) return calRefuse(problem);
  return db.tx(async (tx) => {
    await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
    if (input.calendarId) {
      const calendar = await getCalendar(tx, accountId, input.calendarId);
      if (!calendar) return calRefuse("That calendar was not found.");
      if (calendar.readOnly) return calRefuse("Bookings cannot go to an outside calendar: this app only reads it.");
    }
    if (id && !(await getBookingType(tx, accountId, id))) return calRefuse("That booking type was not found.");
    if ((await tx.query("select 1 from booking_types where mail_account_id = $1 and slug = $2 and id <> $3", [accountId, input.slug, id ?? ""])).length) return calRefuse("Another booking type already has that address.");
    const count = (await tx.query<{ n: number }>("select count(*)::int as n from booking_types where mail_account_id = $1", [accountId]))[0]!.n;
    if (!id && count >= BOOKING_LIMITS.types) return calRefuse(`You can have up to ${BOOKING_LIMITS.types} booking types.`);
    const hours = input.hours && JSON.stringify(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, sortedRanges(input.hours![String(day)] ?? [])])));
    const typeId = id ?? `bt_${randomUUID()}`;
    await tx.query(
      `insert into booking_types (id, mail_account_id, calendar_id, slug, name, description, location, minutes, step_minutes, buffer_before, buffer_after, notice_minutes, horizon_days, daily_limit, hours, position, published_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       on conflict (id) do update set calendar_id = $3, slug = $4, name = $5, description = $6, location = $7, minutes = $8, step_minutes = $9, buffer_before = $10, buffer_after = $11, notice_minutes = $12, horizon_days = $13, daily_limit = $14, hours = $15, published_by = $17, updated_at = now()`,
      [typeId, accountId, input.calendarId, input.slug, plainLine(input.name, 80), plainText(input.description, 1000), plainLine(input.location, 200), input.minutes, input.stepMinutes, input.bufferBefore, input.bufferAfter, input.noticeMinutes, input.horizonDays, input.dailyLimit, hours, count, await responsibleUser(tx, accountId)],
    );
    return { ok: true as const, id: typeId };
  });
}

export async function switchBookingType(db: Queryable, accountId: string, id: string, enabled: boolean): Promise<boolean> {
  const by = enabled ? await responsibleUser(db, accountId) : null;
  return (await db.query("update booking_types set enabled = $3, published_by = case when $3 then $4 else published_by end, updated_at = now() where mail_account_id = $1 and id = $2 returning id", [accountId, id, enabled, by])).length > 0;
}
/** Bookings already made stay; they keep the type's name. */
export async function deleteBookingType(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from booking_types where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length > 0;
}
