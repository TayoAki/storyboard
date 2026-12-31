import { addDays, isValidTimeZone } from "./digest";

/**
 * Wall-clock times and instants for the calendar. An event is stored as
 * instants plus the zone it was made in; anything that repeats is worked out
 * in that zone's wall-clock time and only then turned into instants, so a
 * 09:00 meeting stays at 09:00 when the clocks change.
 */

export const DAY_MS = 86_400_000;
export const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", era: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(zone, found);
  }
  return found;
}

/** The wall clock of an instant in a zone, as if it were UTC (milliseconds). */
export function wallClock(instant: Date | number, zone: string): number {
  const time = typeof instant === "number" ? instant : instant.getTime();
  const read: Record<string, string> = {};
  for (const part of formatter(zone).formatToParts(time)) read[part.type] = part.value;
  return Date.UTC(Number(read.year), Number(read.month) - 1, Number(read.day), Number(read.hour), Number(read.minute), Number(read.second));
}

/** How far a zone is ahead of UTC at an instant, in milliseconds. Not always whole hours. */
export function zoneOffset(instant: Date | number, zone: string): number {
  const time = Math.floor((typeof instant === "number" ? instant : instant.getTime()) / 1000) * 1000;
  return wallClock(time, zone) - time;
}

/**
 * The instant of a wall-clock reading in a zone. When the clocks change:
 * a time that happens twice means the first one, and a time that is skipped
 * moves forward by the length of the gap (02:30 becomes 03:30), as the
 * iCalendar standard says.
 */
export function instantOfWall(wall: number, zone: string): Date {
  const before = zoneOffset(wall - DAY_MS, zone);
  const after = zoneOffset(wall + DAY_MS, zone);
  const first = wall - before;
  if (before === after) return new Date(first);
  const second = wall - after;
  const valid = [first, second].filter((time) => time + zoneOffset(time, zone) === wall);
  return new Date(valid.length > 0 ? Math.min(...valid) : first);
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** True for a date that exists, between 1970 and 2199. */
export function isRealDay(day: unknown): day is string {
  const match = typeof day === "string" ? DAY.exec(day) : null;
  if (!match || Number(match[1]) < 1970 || Number(match[1]) > 2199) return false;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) === day;
}
export const isClockTime = (time: unknown): time is string => typeof time === "string" && CLOCK.test(time);

export const dayToUtc = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const utcToDay = (time: number): string => new Date(time).toISOString().slice(0, 10);
/** Whole days from one date to another. */
export const daysBetween = (from: string, to: string): number => Math.round((dayToUtc(to) - dayToUtc(from)) / DAY_MS);

/** Minutes after midnight for "HH:MM"; "24:00" is the end of the day. */
export function clockMinutes(time: string): number {
  if (time === "24:00") return 1440;
  const match = CLOCK.exec(time);
  if (!match) throw new Error(`Not a time: ${time}`);
  return Number(match[1]) * 60 + Number(match[2]);
}
export const minutesToClock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The instant of "HH:MM" (or "24:00") on a date in a zone. */
export const instantAt = (day: string, time: string, zone: string): Date => instantOfWall(dayToUtc(day) + clockMinutes(time) * MINUTE_MS, zone);
/** The first instant of a date in a zone. */
export const startOfDay = (day: string, zone: string): Date => instantAt(day, "00:00", zone);
/** The date and "HH:MM" an instant shows on a clock in a zone. */
export function wallParts(instant: Date | number, zone: string): { day: string; time: string; minutes: number } {
  const wall = wallClock(instant, zone);
  const day = utcToDay(wall);
  const minutes = Math.floor((wall - dayToUtc(day)) / MINUTE_MS);
  return { day, time: minutesToClock(minutes), minutes };
}

/** The first day of the week a date is in. `weekStart` is 0 for Sunday. */
export function startOfWeek(day: string, weekStart: number): string {
  const weekday = new Date(dayToUtc(day)).getUTCDay();
  return addDays(day, -((weekday - weekStart + 7) % 7));
}
export const startOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;
export function addMonths(day: string, count: number): string {
  const date = new Date(dayToUtc(startOfMonth(day)));
  date.setUTCMonth(date.getUTCMonth() + count);
  return utcToDay(date.getTime());
}
/** The days a month view shows: whole weeks covering the month. */
export function monthGrid(day: string, weekStart: number): string[] {
  const first = startOfWeek(startOfMonth(day), weekStart);
  const last = addDays(startOfWeek(addDays(addMonths(day, 1), -1), weekStart), 6);
  return Array.from({ length: daysBetween(first, last) + 1 }, (_, i) => addDays(first, i));
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

/** "Thu 31 Dec 2026". */
export function dayLabel(day: string, withYear = true): string {
  const date = new Date(dayToUtc(day));
  return `${WEEKDAY[date.getUTCDay()]} ${date.getUTCDate()} ${MONTH[date.getUTCMonth()]}${withYear ? ` ${date.getUTCFullYear()}` : ""}`;
}
export const monthLabel = (day: string): string => `${MONTH_LONG[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** "UTC+05:45". */
export function offsetLabel(instant: Date | number, zone: string): string {
  const minutes = Math.round(zoneOffset(instant, zone) / MINUTE_MS);
  return `UTC${minutes < 0 ? "−" : "+"}${minutesToClock(Math.abs(minutes))}`;
}
export const zoneName = (zone: string): string => zone.replace(/_/g, " ");

/** "Thu 31 Dec 2026, 14:00 to 14:30", naming the second day only when it differs. */
export function rangeLabel(start: Date, end: Date, zone: string): string {
  const from = wallParts(start, zone);
  const to = wallParts(end, zone);
  if (from.day === to.day) return `${dayLabel(from.day)}, ${from.time} to ${to.time}`;
  return `${dayLabel(from.day)}, ${from.time} to ${dayLabel(to.day)}, ${to.time}`;
}
/** The same for whole days; `endDay` is the day after the last one. */
export function allDayLabel(startDay: string, endDay: string): string {
  const last = addDays(endDay, -1);
  return last <= startDay ? `${dayLabel(startDay)}, all day` : `${dayLabel(startDay)} to ${dayLabel(last)}, all day`;
}
export const durationLabel = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "", rest || !hours ? `${rest} minutes` : ""].filter(Boolean).join(" ");
};

/** The zone if this computer knows it, by its usual name; otherwise null. */
export function knownZone(zone: unknown): string | null {
  if (typeof zone !== "string" || !zone || zone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone)) return null;
  return isValidTimeZone(zone) ? zone : null;
}

/** Every change of a zone's offset between two instants, to the second. */
export function zoneChanges(zone: string, from: Date, to: Date): { at: Date; before: number; after: number }[] {
  const changes: { at: Date; before: number; after: number }[] = [];
  const step = 7 * DAY_MS;
  let low = from.getTime();
  let offset = zoneOffset(low, zone);
  while (low < to.getTime()) {
    const high = Math.min(low + step, to.getTime());
    const next = zoneOffset(high, zone);
    if (next !== offset) {
      let a = low;
      let b = high;
      while (b - a > 1000) {
        const middle = Math.floor((a + b) / 2000) * 1000;
        if (middle <= a) break;
        if (zoneOffset(middle, zone) === offset) a = middle;
        else b = middle;
      }
      changes.push({ at: new Date(b), before: offset, after: next });
      offset = next;
    }
    low = high;
  }
  return changes;
}
