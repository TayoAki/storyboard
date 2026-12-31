import { createHash } from "node:crypto";
import { addDays, BOOKING_LIMITS, DAY_MS, freeSlots, MINUTE_MS, wallParts, type BusyTime } from "@app/core";
import { bookingTypesFrom, toBookingPage, type BookingPage, type BookingType } from "./booking-setup";
import { calendarBusyTimes } from "./calendar-events";
import { dayHoursByDay, getCalendarSettings, listDayHours } from "./calendar-store";
import type { Queryable } from "./db";

/** Free slots and limits behind the public page. Nothing here says why a time is not free. */

export type PublicType = { accountId: string; page: BookingPage; type: BookingType; hostZone: string };

/** A type that can be booked right now, by its public address. Null for anything else, without saying which part was wrong. */
export async function findPublicType(db: Queryable, handle: string, slug: string): Promise<PublicType | null> {
  const [row] = await db.query(
    `select p.*, to_jsonb(t) as type from booking_pages p join booking_types t on t.mail_account_id = p.mail_account_id join mail_accounts a on a.id = p.mail_account_id
     where p.handle = $1 and t.slug = $2 and p.enabled and t.enabled and a.status = 'active'`,
    [handle, slug],
  );
  const [type] = row ? await bookingTypesFrom(db, row.mail_account_id, [row.type]) : [];
  return row && type && !type.stopped ? { accountId: row.mail_account_id, page: toBookingPage(row), type, hostZone: (await getCalendarSettings(db, row.mail_account_id)).timezone } : null;
}

/** A public page with the types people can book. */
export async function findPublicPage(db: Queryable, handle: string): Promise<{ page: Pick<BookingPage, "handle" | "hostName" | "intro">; types: Pick<BookingType, "slug" | "name" | "description" | "minutes" | "location">[] } | null> {
  const [row] = await db.query("select p.* from booking_pages p join mail_accounts a on a.id = p.mail_account_id where p.handle = $1 and p.enabled and a.status = 'active'", [handle]);
  if (!row) return null;
  const rows = await db.query("select * from booking_types where mail_account_id = $1 and enabled order by position, created_at, id", [row.mail_account_id]);
  const types = (await bookingTypesFrom(db, row.mail_account_id, rows)).filter((type) => !type.stopped);
  // Nobody stands behind anything on it: the page is not there.
  if (rows.length > 0 && types.length === 0) return null;
  return { page: { handle: row.handle, hostName: row.host_name, intro: row.intro }, types: types.map(({ slug, name, description, minutes, location }) => ({ slug, name, description, minutes, location })) };
}

/** Live bookings as busy time, each with the room it keeps for itself. */
async function bookingTimes(db: Queryable, accountId: string, from: Date, to: Date, except?: string): Promise<BusyTime[]> {
  const rows = await db.query(
    `select starts_at, ends_at, buffer_before, buffer_after from bookings
     where mail_account_id = $1 and status = 'confirmed' and starts_at < $3::timestamptz + interval '1 day' and ends_at > $2::timestamptz - interval '1 day' and id <> $4`,
    [accountId, from, to, except ?? ""],
  );
  return rows.map((row) => ({ start: row.starts_at, end: row.ends_at, before: row.buffer_before, after: row.buffer_after }));
}

/** The type's free start times in [from, to). `except` is a booking being moved: its own time does not stand in its way. */
export async function typeSlots(db: Queryable, accountId: string, type: BookingType, input: { from: Date; to: Date; now: Date; except?: string }): Promise<Date[]> {
  const from = new Date(Math.max(input.from.getTime(), input.now.getTime()));
  const to = new Date(Math.min(input.to.getTime(), from.getTime() + BOOKING_LIMITS.windowDays * DAY_MS));
  if (to <= from) return [];
  const room = (Math.max(type.bufferBefore, type.bufferAfter) + type.minutes) * MINUTE_MS;
  const reach = { from: new Date(from.getTime() - room), to: new Date(to.getTime() + room) };
  const settings = await getCalendarSettings(db, accountId);
  const zone = settings.timezone;
  // One after the other: this also runs inside a transaction, which has one connection.
  const events = await calendarBusyTimes(db, accountId, { ...reach, zone });
  const booked = await bookingTimes(db, accountId, reach.from, reach.to, input.except);
  const special = await listDayHours(db, accountId, addDays(wallParts(from, zone).day, -1));
  const perDay = type.dailyLimit === null ? [] : await db.query<{ day: string; n: number }>(
    `select to_char(starts_at at time zone $2, 'YYYY-MM-DD') as day, count(*)::int as n from bookings
     where mail_account_id = $1 and booking_type_id = $3 and status = 'confirmed' and id <> $4 and ends_at > $5::timestamptz - interval '2 days' group by 1`,
    [accountId, zone, type.id, input.except ?? "", from],
  );
  return freeSlots({
    hours: type.hours ?? settings.hours, exceptions: dayHoursByDay(special), zone, busy: [...events, ...booked], now: input.now, from, to, minutes: type.minutes, step: type.stepMinutes, before: type.bufferBefore, after: type.bufferAfter,
    notice: type.noticeMinutes, horizonDays: type.horizonDays, ...(type.dailyLimit === null ? {} : { perDay: { limit: type.dailyLimit, counts: Object.fromEntries(perDay.map((row) => [row.day, row.n])) } }),
  });
}

// ---- limits ----

/** An address as it is counted: only a fingerprint is kept, and an IPv6 address counts by its /64, which one person usually has whole. */
export function sourceFingerprint(accountId: string, address: string): string {
  let source = address.trim().toLowerCase();
  if (source.startsWith("::ffff:") && source.includes(".")) source = source.slice(7);
  if (source.includes(":")) {
    const [head = "", tail] = source.split("%")[0]!.split("::");
    const left = head ? head.split(":") : [];
    const right = tail ? tail.split(":") : [];
    const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
    source = full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
  }
  return createHash("sha256").update(`${accountId}|${source}`).digest("hex").slice(0, 32);
}

export type RateRule = { bucket: string; seconds: number; max: number };
/** Looking at free times, booking, and booking one type at all. The last one holds when the caller's address cannot be trusted. */
export const slotRules = (source: string): RateRule[] => [{ bucket: `look:${source}`, seconds: 600, max: 120 }];
export const bookRules = (source: string, typeId: string): RateRule[] => [
  { bucket: `book:${source}`, seconds: 3600, max: 10 },
  { bucket: `book-day:${source}`, seconds: 86_400, max: 25 },
  { bucket: `type:${typeId}`, seconds: 3600, max: 60 },
];

/**
 * Count one use against each rule and say whether all still allow it. One
 * statement per rule adds and reads together, so requests arriving at the
 * same moment cannot slip past. A refused try counts too.
 */
export async function withinRate(db: Queryable, accountId: string, rules: RateRule[], now: Date): Promise<boolean> {
  let allowed = true;
  for (const rule of rules) {
    const start = new Date(Math.floor(now.getTime() / 1000 / rule.seconds) * rule.seconds * 1000);
    const [row] = await db.query<{ used: number }>(
      `insert into booking_rate_limits (mail_account_id, bucket, window_start, used) values ($1, $2, $3, 1)
       on conflict (mail_account_id, bucket, window_start) do update set used = booking_rate_limits.used + 1 returning used`,
      [accountId, rule.bucket, start],
    );
    if (row!.used > rule.max) allowed = false;
    // The first use in a new window clears out what is long over.
    if (row!.used === 1) await db.query("delete from booking_rate_limits where mail_account_id = $1 and window_start < $2::timestamptz - interval '2 days'", [accountId, now]);
  }
  return allowed;
}
