import { addDays, weekdayOf } from "./digest";
import { clockMinutes, daysBetween, instantAt, isClockTime, MINUTE_MS, wallParts, WEEKDAY_LONG } from "./calendar-time";

/** Free time: working hours, minus days off, minus what is already there. Pure, so the public page and the owner's screens agree. */

export type HourRange = { start: string; end: string };
/** Hours for each weekday, "0" for Sunday. A missing or empty day is a day off. */
export type WeekHours = Record<string, HourRange[]>;

const nineToFive = [{ start: "09:00", end: "17:00" }];
export const DEFAULT_WEEK_HOURS: WeekHours = { "0": [], "1": nineToFive, "2": nineToFive, "3": nineToFive, "4": nineToFive, "5": nineToFive, "6": [] };
export const MAX_RANGES_PER_DAY = 6;

/** Why a day's hours cannot be used, or null. */
export function hoursProblem(ranges: readonly HourRange[]): string | null {
  if (!Array.isArray(ranges) || ranges.length > MAX_RANGES_PER_DAY) return `A day can have at most ${MAX_RANGES_PER_DAY} periods.`;
  let end = -1;
  for (const range of [...ranges].sort((a, b) => String(a?.start).localeCompare(String(b?.start)))) {
    if (!isClockTime(range?.start) || !(isClockTime(range?.end) || range?.end === "24:00")) return "Hours need a start and an end, such as 09:00 and 17:00.";
    if (clockMinutes(range.end) <= clockMinutes(range.start)) return "A period must end after it starts.";
    if (clockMinutes(range.start) < end) return "Two periods on the same day overlap.";
    end = clockMinutes(range.end);
  }
  return null;
}

export function weekHoursProblem(hours: unknown): string | null {
  if (!hours || typeof hours !== "object") return "The working hours cannot be read.";
  for (const [day, ranges] of Object.entries(hours)) {
    if (!/^[0-6]$/.test(day)) return "The working hours cannot be read.";
    const problem = hoursProblem(ranges as HourRange[]);
    if (problem) return `${WEEKDAY_LONG[Number(day)]}: ${problem}`;
  }
  return null;
}
export const sortedRanges = (ranges: readonly HourRange[]): HourRange[] => [...ranges].sort((a, b) => a.start.localeCompare(b.start)).map(({ start, end }) => ({ start, end }));

export type BusyTime = {
  start: Date;
  end: Date;
  /** Room this appointment itself keeps before and after, in minutes. */
  before?: number;
  after?: number;
};

export type FreeSlotInput = {
  hours: WeekHours;
  /** Hours for one date that replace the weekday's. An empty list is a day off. */
  exceptions?: Record<string, HourRange[]>;
  /** The zone the hours are written in. */
  zone: string;
  busy: readonly BusyTime[];
  now: Date;
  from: Date;
  to: Date;
  minutes: number;
  /** Minutes between the starts offered. */
  step: number;
  before?: number;
  after?: number;
  /** Shortest notice, in minutes. */
  notice?: number;
  /** How many days ahead can be booked, counted in the owner's dates. */
  horizonDays?: number;
  /** Most appointments on one of the owner's dates, and how many there are already. */
  perDay?: { limit: number; counts: Record<string, number> };
  limit?: number;
};

export function overlapsBusy(start: number, end: number, before: number, after: number, busy: readonly BusyTime[]): boolean {
  return busy.some((one) => {
    const from = one.start.getTime();
    const to = one.end.getTime();
    if (to <= from) return false;
    // Room is kept on both sides: this one's from the other's time, and the other's from this one.
    return (start - before < to && end + after > from) || (start < to + (one.after ?? 0) * MINUTE_MS && end > from - (one.before ?? 0) * MINUTE_MS);
  });
}

/**
 * Start times that are free, in order. Starts are counted in real minutes
 * from the start of each period of working hours, so a day with a clock
 * change offers neither a time that does not exist nor the same instant twice.
 */
export function freeSlots(input: FreeSlotInput): Date[] {
  const { zone, now, minutes } = input;
  const step = Math.max(5, input.step) * MINUTE_MS;
  const length = minutes * MINUTE_MS;
  const before = (input.before ?? 0) * MINUTE_MS;
  const after = (input.after ?? 0) * MINUTE_MS;
  const today = wallParts(now, zone).day;
  const earliest = Math.max(input.from.getTime(), now.getTime() + (input.notice ?? 0) * MINUTE_MS);
  const lastDay = input.horizonDays === undefined ? null : addDays(today, input.horizonDays);
  const until = input.to.getTime();
  if (until <= earliest || minutes < 1) return [];
  const first = wallParts(earliest, zone).day;
  const last = wallParts(until, zone).day;
  const busy = input.busy.filter((one) => one.end.getTime() + (one.after ?? 0) * MINUTE_MS + before > earliest && one.start.getTime() - (one.before ?? 0) * MINUTE_MS - after < until + length);

  const out: Date[] = [];
  const days = Math.min(400, daysBetween(first, last));
  for (let offset = 0; offset <= days; offset++) {
    const day = addDays(first, offset);
    if (lastDay && day > lastDay) break;
    if (input.perDay && (input.perDay.counts[day] ?? 0) >= input.perDay.limit) continue;
    const ranges = input.exceptions?.[day] ?? input.hours[String(weekdayOf(day))] ?? [];
    let previous = -Infinity;
    for (const range of sortedRanges(ranges)) {
      const open = instantAt(day, range.start, zone).getTime();
      const close = instantAt(day, range.end, zone).getTime();
      for (let start = open; start + length <= close; start += step) {
        if (start < earliest || start >= until || start <= previous) continue;
        previous = start;
        if (overlapsBusy(start, start + length, before, after, busy)) continue;
        out.push(new Date(start));
        if (out.length >= (input.limit ?? 5000)) return out;
      }
    }
  }
  return out;
}

/** A few times spread over different days, for a suggestion in an email. */
export function spreadSlots(slots: readonly Date[], zone: string, count: number, minutes: number): Date[] {
  const byDay = new Map<string, Date[]>();
  for (const slot of slots) {
    const { day } = wallParts(slot, zone);
    byDay.set(day, [...(byDay.get(day) ?? []), slot]);
  }
  const picked: Date[] = [];
  for (let round = 0; picked.length < count && round < 10; round++) {
    let added = false;
    for (const slotsOfDay of byDay.values()) {
      if (picked.length >= count) break;
      // Morning first, then afternoon, then whatever is left; never two that overlap.
      const wanted = round % 2 === 0 ? slotsOfDay : [...slotsOfDay].reverse();
      const next = wanted.find((slot) => !picked.some((taken) => Math.abs(taken.getTime() - slot.getTime()) < minutes * MINUTE_MS));
      if (next) {
        picked.push(next);
        added = true;
      }
    }
    if (!added) break;
  }
  return picked.sort((a, b) => a.getTime() - b.getTime());
}
