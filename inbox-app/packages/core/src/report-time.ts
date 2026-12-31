import { addDays, isValidTimeZone, localDay, weekdayOf, zonedTimeToUtc } from "./digest";

/** Periods, working time and send times for the email reports. Everything counts whole local days, so clock changes are handled in one place. */

export const REPORT_PERIODS = ["last_7", "last_30", "last_90", "last_365", "last_week", "last_month"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];
export const REPORT_PERIOD_LABEL: Record<ReportPeriod, string> = {
  last_7: "Last 7 days", last_30: "Last 30 days", last_90: "Last 90 days", last_365: "Last 12 months", last_week: "Last week", last_month: "Last month",
};
export const isReportPeriod = (value: unknown): value is ReportPeriod => (REPORT_PERIODS as readonly unknown[]).includes(value);

/** Whole local days, both ends included. */
export type DaySpan = { from: string; to: string };

/** The Monday of the week a day is in. Weeks run Monday to Sunday. */
export const weekStart = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const nextMonth = (day: string) => monthStart(addDays(monthStart(day), 31));
export const previousMonth = (day: string) => monthStart(addDays(monthStart(day), -1));

/** The days a period covers. "Last n days" ends today; "last week" and "last month" are the last finished ones. */
export function periodDays(period: ReportPeriod, timezone: string, now: Date): DaySpan {
  const today = localDay(now, timezone);
  if (period === "last_week") { const monday = addDays(weekStart(today), -7); return { from: monday, to: addDays(monday, 6) }; }
  if (period === "last_month") { const first = previousMonth(today); return { from: first, to: addDays(monthStart(today), -1) }; }
  const days = { last_7: 7, last_30: 30, last_90: 90, last_365: 365 }[period];
  return { from: addDays(today, -(days - 1)), to: today };
}

export function daysIn(span: DaySpan): string[] {
  const out: string[] = [];
  for (let day = span.from; day <= span.to && out.length < 5000; day = addDays(day, 1)) out.push(day);
  return out;
}

/** The first instant of a local day. */
export const dayStart = (day: string, timezone: string) => zonedTimeToUtc(day, "00:00", timezone);

/** The last `count` weeks or months, oldest first, ending with the one now running. */
export function recentSpans(by: "week" | "month", count: number, timezone: string, now: Date): (DaySpan & { finished: boolean })[] {
  const today = localDay(now, timezone);
  const out: (DaySpan & { finished: boolean })[] = [];
  let from = by === "week" ? weekStart(today) : monthStart(today);
  for (let index = 0; index < count; index++) {
    const to = by === "week" ? addDays(from, 6) : addDays(nextMonth(from), -1);
    out.unshift({ from, to, finished: to < today });
    from = by === "week" ? addDays(from, -7) : previousMonth(from);
  }
  return out;
}

// ---- working time -------------------------------------------------------------

export type WorkingHours = { timezone: string; /** 0 is Sunday. */ days: number[]; start: string; end: string };
export const DEFAULT_WORKING_HOURS: Omit<WorkingHours, "timezone"> = { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };

/** What is wrong with these working hours, in plain words, or null. */
export function workingHoursProblem(hours: WorkingHours): string | null {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(hours.start) || !time.test(hours.end)) return "Times must look like 09:00.";
  if (hours.end <= hours.start) return "The end must be later than the start.";
  if (hours.days.length === 0 || hours.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return "Choose at least one day of the week.";
  if (!isValidTimeZone(hours.timezone)) return "That time zone is not known.";
  return null;
}

/**
 * Measures the working time between two instants: the part of the stretch that
 * lies inside working hours, by the real clock. A message that arrives on
 * Friday evening starts to count on Monday morning; an answer sent at night
 * counts up to the end of the working day before it.
 *
 * Built once for the span it is used on, so that measuring thousands of
 * answers does not work out the same days again.
 */
export function workClock(hours: WorkingHours, from: Date, to: Date): (start: Date | number, end: Date | number) => number {
  const starts: number[] = [];
  const ends: number[] = [];
  const before: number[] = [];
  let total = 0;
  const last = addDays(localDay(to, hours.timezone), 1);
  for (let day = addDays(localDay(from, hours.timezone), -1); day <= last; day = addDays(day, 1)) {
    if (!hours.days.includes(weekdayOf(day))) continue;
    const open = zonedTimeToUtc(day, hours.start, hours.timezone).getTime();
    const close = zonedTimeToUtc(day, hours.end, hours.timezone).getTime();
    if (close <= open) continue; // the whole window fell into the hour a clock change skips
    starts.push(open);
    ends.push(close);
    before.push(total);
    total += close - open;
  }
  /** Working milliseconds from the beginning of the span up to an instant. */
  const upTo = (at: number): number => {
    let low = 0;
    let high = starts.length;
    while (low < high) { const middle = (low + high) >> 1; if (starts[middle]! <= at) low = middle + 1; else high = middle; }
    if (low === 0) return 0;
    return before[low - 1]! + Math.min(at, ends[low - 1]!) - starts[low - 1]!;
  };
  return (start, end) => Math.max(0, upTo(Number(end)) - upTo(Number(start))) / 1000;
}

// ---- when a saved report goes out ----------------------------------------------

export type ReportSchedule = { every: "off" | "week" | "month"; /** 0 is Sunday. */ weekday: number; /** 1 to 28, so that every month has it. */ monthDay: number; time: string };

/** The next time after `now`. Null when it is off. */
export function nextReportRun(schedule: ReportSchedule, timezone: string, now: Date, after?: string): { day: string; runAt: Date } | null {
  if (schedule.every === "off") return null;
  const fits = (day: string) => (schedule.every === "week" ? weekdayOf(day) === schedule.weekday : Number(day.slice(8)) === schedule.monthDay);
  let day = localDay(now, timezone);
  for (let tries = 0; tries < 70; tries++, day = addDays(day, 1)) {
    if (!fits(day) || (after && day <= after)) continue;
    const runAt = zonedTimeToUtc(day, schedule.time, timezone);
    if (runAt.getTime() > now.getTime()) return { day, runAt };
  }
  return null;
}
