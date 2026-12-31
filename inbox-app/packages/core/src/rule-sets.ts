import { addDays, formatDay, isValidTimeZone, localDay, zonedTimeToUtc } from "./digest";

/** When a rule set works. Every part is optional; the parts that are given must all hold. Read in the account's time zone. */
export type RuleSetSchedule = {
  /** First and last day, "YYYY-MM-DD", both included. */
  from?: string;
  to?: string;
  /** 0 = Sunday … 6 = Saturday. Absent: every day. */
  weekdays?: number[];
  /** "HH:MM". An end before the start runs past midnight and belongs to the day it started. */
  start?: string;
  end?: string;
};

export type RuleSetState = { on: boolean; why: "switched_off" | "always" | "in_schedule" | "outside_schedule" };

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A real calendar day: "2027-02-30" is refused. */
const isDay = (day: string) => DAY.test(day) && addDays(day, 0) === day;

/** What is wrong with a schedule, in words for the user, or null. */
export function scheduleProblem(schedule: RuleSetSchedule): string | null {
  const { from, to, weekdays, start, end } = schedule;
  if ((from !== undefined && !isDay(from)) || (to !== undefined && !isDay(to))) return "Choose a real date.";
  if (from && to && to < from) return "The last day is before the first day.";
  if (weekdays && (weekdays.length === 0 || new Set(weekdays).size !== weekdays.length || weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) return "Choose at least one day of the week.";
  if ((start === undefined) !== (end === undefined)) return "Set both a start and an end time.";
  if (start !== undefined && end !== undefined && (!TIME.test(start) || !TIME.test(end))) return "Enter times as hours and minutes, like 09:00.";
  if (start !== undefined && start === end) return "The start and end time are the same. Leave both empty for the whole day.";
  return null;
}

/** Nothing chosen means "whenever the set is on", which is stored as no schedule at all. */
export function cleanSchedule(schedule: RuleSetSchedule | null | undefined): RuleSetSchedule | null {
  if (!schedule) return null;
  const { from, to, weekdays, start, end } = schedule;
  const clean: RuleSetSchedule = {
    ...(from ? { from } : {}), ...(to ? { to } : {}),
    ...(weekdays && weekdays.length < 7 ? { weekdays: [...weekdays].sort() } : {}),
    ...(start ? { start } : {}), ...(end ? { end } : {}),
  };
  return Object.keys(clean).length ? clean : null;
}

function localTime(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(instant);
}

function dayAllowed(schedule: RuleSetSchedule, day: string): boolean {
  if ((schedule.from && day < schedule.from) || (schedule.to && day > schedule.to)) return false;
  return !schedule.weekdays || schedule.weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay());
}

export function inSchedule(schedule: RuleSetSchedule, now: Date, timezone: string): boolean {
  const zone = isValidTimeZone(timezone) ? timezone : "UTC";
  const today = localDay(now, zone);
  const { start, end } = schedule;
  if (!start || !end) return dayAllowed(schedule, today);
  const time = localTime(now, zone);
  if (start < end) return time >= start && time < end && dayAllowed(schedule, today);
  return (time >= start && dayAllowed(schedule, today)) || (time < end && dayAllowed(schedule, addDays(today, -1)));
}

/** Whether the rules of a set may match right now. */
export function ruleSetState(set: { enabled: boolean; schedule?: RuleSetSchedule | null }, now: Date, timezone: string): RuleSetState {
  if (!set.enabled) return { on: false, why: "switched_off" };
  if (!set.schedule) return { on: true, why: "always" };
  return inSchedule(set.schedule, now, timezone) ? { on: true, why: "in_schedule" } : { on: false, why: "outside_schedule" };
}

/** The next moment the schedule starts or stops, or null when it never changes again. */
export function nextScheduleChange(schedule: RuleSetSchedule, now: Date, timezone: string): Date | null {
  const zone = isValidTimeZone(timezone) ? timezone : "UTC";
  const today = localDay(now, zone);
  const around = (day: string) => Array.from({ length: 10 }, (_, n) => addDays(day, n - 1));
  const days = new Set([...around(today), ...(schedule.from && schedule.from > today ? around(schedule.from) : []), ...(schedule.to && schedule.to >= today ? [addDays(schedule.to, 1)] : [])]);
  const moments = [...days].flatMap((day) => ["00:00", schedule.start, schedule.end].filter((time): time is string => Boolean(time)).map((time) => zonedTimeToUtc(day, time, zone)));
  const current = inSchedule(schedule, now, zone);
  return moments.filter((moment) => moment > now).sort((a, b) => a.getTime() - b.getTime()).find((moment) => inSchedule(schedule, moment, zone) !== current) ?? null;
}

/** "Monday to Friday, 18:00 to 08:00 the next day, from 20 Dec to 2 Jan" in plain words. */
export function describeSchedule(schedule: RuleSetSchedule | null | undefined): string {
  if (!schedule) return "Whenever the set is on";
  const parts: string[] = [];
  const days = schedule.weekdays ? [...schedule.weekdays].sort() : null;
  if (days) {
    const key = days.join("");
    parts.push(key === "12345" ? "Monday to Friday" : key === "06" ? "Saturday and Sunday" : days.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => NAMES[day]).join(", "));
  } else if (schedule.start) parts.push("Every day");
  if (schedule.start && schedule.end) parts.push(`${schedule.start} to ${schedule.end}${schedule.end < schedule.start ? " the next day" : ""}`);
  const { from, to } = schedule;
  if (from && to) parts.push(from === to ? `on ${formatDay(from)}` : `from ${formatDay(from)} to ${formatDay(to)}`);
  else if (from) parts.push(`from ${formatDay(from)}`);
  else if (to) parts.push(`until ${formatDay(to)}`);
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
