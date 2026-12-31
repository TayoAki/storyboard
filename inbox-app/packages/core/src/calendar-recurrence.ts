import { addDays } from "./digest";
import { DAY_MS, dayLabel, dayToUtc, daysBetween, instantOfWall, isRealDay, MONTH_LONG, startOfDay, startOfWeek, utcToDay, wallClock, WEEKDAY_LONG } from "./calendar-time";

/**
 * Repeating events: the part of the iCalendar repeat rule people use. A rule
 * this app does not understand is refused with a reason rather than guessed
 * at. Everything here is bounded: a hostile rule costs a fixed amount of work.
 */

export type RepeatFreq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type RepeatRule = {
  freq: RepeatFreq;
  interval: number;
  /** Total number of occurrences, including the first. */
  count?: number;
  /** Last moment an occurrence may start: a date, or an instant as ISO text. */
  until?: string;
  /** Weekdays, 0 for Sunday. `n` is "the 2nd" (2) or "the last" (-1) of the month. */
  byDay?: { day: number; n?: number }[];
  /** Days of the month; -1 is the last. */
  byMonthDay?: number[];
  byMonth?: number[];
  /** Picks from the days a month offers: -1 with Monday to Friday is the last working day. */
  bySetPos?: number[];
  weekStart: number;
};

const CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
export const MAX_REPEAT_COUNT = 1000;
const LAST_YEAR = 2199;

type Parsed = { ok: true; rule: RepeatRule } | { ok: false; error: string };
const no = (error: string): Parsed => ({ ok: false, error });

function numbers(text: string, min: number, max: number): number[] | null {
  const list = text.split(",").map((part) => (/^[+-]?\d{1,3}$/.test(part) ? Number(part) : NaN));
  return list.length <= 31 && list.every((n) => n !== 0 && n >= min && n <= max) ? [...new Set(list)] : null;
}

/** "20261231" or "20261231T140000Z" as this app stores it: a date, or ISO text. */
export function parseUntil(text: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(text);
  if (!match) return null;
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  if (!isRealDay(day)) return null;
  if (!match[7]) return day;
  const at = new Date(`${day}T${match[4]}:${match[5]}:${match[6]}Z`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export function parseRepeat(text: string): Parsed {
  if (text.length > 500) return no("The repeat rule is too long.");
  const parts = new Map<string, string>();
  for (const part of text.trim().replace(/^RRULE:/i, "").split(";")) {
    if (!part) continue;
    const at = part.indexOf("=");
    const name = part.slice(0, at).toUpperCase();
    if (at < 1 || parts.has(name)) return no("The repeat rule cannot be read.");
    parts.set(name, part.slice(at + 1).trim().toUpperCase());
  }
  const freq = parts.get("FREQ") as RepeatFreq;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return no("Only daily, weekly, monthly and yearly repeats are supported.");
  for (const name of parts.keys()) if (!["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"].includes(name)) return no("The repeat rule uses a part that is not supported.");
  const rule: RepeatRule = { freq, interval: 1, weekStart: 1 };

  const whole = (name: string, max: number) => (/^\d{1,4}$/.test(parts.get(name)!) && Number(parts.get(name)) >= 1 && Number(parts.get(name)) <= max ? Number(parts.get(name)) : null);
  if (parts.has("INTERVAL")) {
    const interval = whole("INTERVAL", 999);
    if (!interval) return no("The repeat interval is not a number from 1 to 999.");
    rule.interval = interval;
  }
  if (parts.has("COUNT") && parts.has("UNTIL")) return no("A repeat ends after a number of times or on a date, not both.");
  if (parts.has("COUNT")) {
    const count = whole("COUNT", MAX_REPEAT_COUNT);
    if (!count) return no(`An event can repeat at most ${MAX_REPEAT_COUNT} times. Use an end date, or no end.`);
    rule.count = count;
  }
  if (parts.has("UNTIL")) {
    const until = parseUntil(parts.get("UNTIL")!);
    if (!until) return no("The repeat's end date cannot be read.");
    rule.until = until;
  }
  if (parts.has("WKST")) {
    rule.weekStart = CODES.indexOf(parts.get("WKST")!);
    if (rule.weekStart < 0) return no("The repeat's week start cannot be read.");
  }
  if (parts.has("BYDAY")) {
    const days: NonNullable<RepeatRule["byDay"]> = [];
    for (const entry of parts.get("BYDAY")!.split(",").slice(0, 40)) {
      const match = /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(entry);
      if (!match) return no("The repeat's weekdays cannot be read.");
      if (match[1] && freq !== "MONTHLY" && freq !== "YEARLY") return no("Only a monthly or yearly repeat can say “the 2nd Tuesday”.");
      days.push({ day: CODES.indexOf(match[2]!), ...(match[1] ? { n: Number(match[1]) } : {}) });
    }
    rule.byDay = days;
  }
  if (parts.has("BYMONTHDAY")) {
    const list = numbers(parts.get("BYMONTHDAY")!, -31, 31);
    if (!list || freq === "WEEKLY" || freq === "DAILY") return no("The repeat's days of the month cannot be read.");
    rule.byMonthDay = list;
  }
  if (parts.has("BYMONTH")) {
    const list = numbers(parts.get("BYMONTH")!, 1, 12);
    if (!list) return no("The repeat's months cannot be read.");
    rule.byMonth = list.sort((a, b) => a - b);
  }
  if (parts.has("BYSETPOS")) {
    const list = numbers(parts.get("BYSETPOS")!, -31, 31);
    if (!list || freq !== "MONTHLY") return no("The repeat's position in the month is not supported.");
    rule.bySetPos = list;
  }
  if (freq === "YEARLY" && rule.byDay && !rule.byMonth) return no("A yearly repeat on a weekday needs a month.");
  return { ok: true, rule };
}

const untilText = (until: string) => (until.length === 10 ? until.replace(/-/g, "") : `${until.slice(0, 19).replace(/[-:]/g, "")}Z`);

export function formatRepeat(rule: RepeatRule): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byMonth) parts.push(`BYMONTH=${rule.byMonth.join(",")}`);
  if (rule.byMonthDay) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
  if (rule.byDay) parts.push(`BYDAY=${rule.byDay.map(({ day, n }) => `${n ?? ""}${CODES[day]}`).join(",")}`);
  if (rule.bySetPos) parts.push(`BYSETPOS=${rule.bySetPos.join(",")}`);
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  if (rule.until) parts.push(`UNTIL=${untilText(rule.until)}`);
  if (rule.weekStart !== 1) parts.push(`WKST=${CODES[rule.weekStart]}`);
  return parts.join(";");
}

const ordinal = (n: number): string => (n === -1 ? "last" : n < 0 ? `${ordinal(-n)} to last` : `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`);
const list = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** The rule in words: "Every 2 weeks on Monday and Friday, until Thu 31 Dec 2026". */
export function describeRepeat(rule: RepeatRule): string {
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[rule.freq];
  let text = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  const set = rule.byDay?.map((entry) => entry.day).sort((a, b) => a - b).join("");
  const days = rule.byDay && (set === "12345" && !rule.byDay.some((entry) => entry.n) ? "working days" : list(rule.byDay.map(({ day, n }) => `${n ? `the ${ordinal(n)} ` : ""}${WEEKDAY_LONG[day]}`)));
  if (days) text += rule.bySetPos ? ` on the ${list(rule.bySetPos.map(ordinal))} of ${days}` : ` on ${days}`;
  if (rule.byMonthDay) text += ` on the ${list(rule.byMonthDay.map((n) => (n === -1 ? "last day" : ordinal(n))))}`;
  if (rule.byMonth) text += ` in ${list(rule.byMonth.map((month) => MONTH_LONG[month - 1]!))}`;
  if (rule.count) text += `, ${rule.count} ${rule.count === 1 ? "time" : "times"}`;
  if (rule.until) text += `, until ${dayLabel(rule.until.slice(0, 10))}`;
  return text;
}

// ---- which days a rule falls on ----

const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const iso = (year: number, month: number, day: number) => utcToDay(Date.UTC(year, month - 1, day));

function daysOfMonth(rule: RepeatRule, year: number, month: number, startDay: number): string[] {
  const length = monthLength(year, month);
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  let days: number[] = [];
  if (rule.byMonthDay) days = rule.byMonthDay.map((n) => (n < 0 ? length + 1 + n : n));
  if (rule.byDay) {
    const matching: number[] = [];
    for (let day = 1; day <= length; day++) {
      const weekday = (first + day - 1) % 7;
      const nth = Math.floor((day - 1) / 7) + 1;
      const fromEnd = -(Math.floor((length - day) / 7) + 1);
      if (rule.byDay.some((entry) => entry.day === weekday && (entry.n === undefined || entry.n === nth || entry.n === fromEnd))) matching.push(day);
    }
    days = rule.byMonthDay ? days.filter((day) => matching.includes(day)) : matching;
  }
  if (!rule.byMonthDay && !rule.byDay) days = [startDay];
  days = [...new Set(days)].filter((day) => day >= 1 && day <= length).sort((a, b) => a - b);
  if (rule.bySetPos) days = [...new Set(rule.bySetPos.map((n) => days.at(n > 0 ? n - 1 : n)).filter((day): day is number => day !== undefined))].sort((a, b) => a - b);
  return days.map((day) => iso(year, month, day));
}

/** The dates a rule falls on after its first date, in order. `skipTo` lets a rule without a count jump ahead. */
function* ruleDays(rule: RepeatRule, start: string, skipTo: string, last: string): Generator<string> {
  const year = Number(start.slice(0, 4));
  const month = Number(start.slice(5, 7));
  const dom = Number(start.slice(8, 10));
  const jump = rule.count ? 0 : Math.max(0, daysBetween(start, skipTo));
  const inMonth = (day: string) => !rule.byMonth || rule.byMonth.includes(Number(day.slice(5, 7)));
  if (rule.freq === "DAILY") {
    for (let step = Math.floor(jump / rule.interval) * rule.interval; ; step += rule.interval) {
      const day = addDays(start, step);
      if (day > last) return;
      const matches = inMonth(day) && (!rule.byDay || rule.byDay.some((entry) => entry.day === new Date(dayToUtc(day)).getUTCDay()));
      if (matches) yield day;
    }
  }
  if (rule.freq === "WEEKLY") {
    const week = startOfWeek(start, rule.weekStart);
    const offsets = (rule.byDay ?? [{ day: new Date(dayToUtc(start)).getUTCDay() }]).map((entry) => (entry.day - rule.weekStart + 7) % 7);
    const sorted = [...new Set(offsets)].sort((a, b) => a - b);
    for (let step = Math.floor(jump / 7 / rule.interval) * rule.interval; ; step += rule.interval) {
      const first = addDays(week, step * 7);
      if (first > last) return;
      for (const offset of sorted) if (inMonth(addDays(first, offset))) yield addDays(first, offset);
    }
  }
  if (rule.freq === "MONTHLY") {
    for (let step = Math.floor(Math.max(0, jump / 31 - 1) / rule.interval) * rule.interval; ; step += rule.interval) {
      const y = year + Math.floor((month - 1 + step) / 12);
      const m = ((month - 1 + step) % 12) + 1;
      if (iso(y, m, 1) > last) return;
      if (!rule.byMonth || rule.byMonth.includes(m)) yield* daysOfMonth(rule, y, m, dom);
    }
  }
  for (let y = year + Math.floor(Math.max(0, jump / 366 - 1) / rule.interval) * rule.interval; y <= Number(last.slice(0, 4)); y += rule.interval) {
    for (const m of rule.byMonth ?? [month]) yield* daysOfMonth(rule, y, m, dom);
  }
}

// ---- occurrences ----

/** The times of an event, repeating or not. For an all-day event the dates are what counts. */
export type EventTimes = {
  allDay: boolean;
  startsAt: Date;
  endsAt: Date;
  /** All-day only: first date, and the date after the last one. */
  startDate: string | null;
  endDate: string | null;
  timezone: string;
  repeat: string | null;
  /** Occurrences taken out, by key. */
  exdates: string[];
};
export type Occurrence = {
  /** Names one occurrence for as long as the series keeps its times: the date (all day) or the start as ISO text. */
  key: string;
  start: Date;
  end: Date;
  startDate: string | null;
  endDate: string | null;
};

/**
 * Every occurrence that touches [from, to), in order, at most `limit`.
 * All-day events have no zone of their own: their dates are read in `viewZone`.
 */
export function occurrences(event: EventTimes, from: Date, to: Date, viewZone: string, limit = 1000): Occurrence[] {
  const out: Occurrence[] = [];
  if (to <= from) return out;
  const parsed = event.repeat ? parseRepeat(event.repeat) : null;
  const rule = parsed?.ok ? parsed.rule : null;
  const allDay = event.allDay && event.startDate && event.endDate;
  const span = allDay ? Math.max(1, daysBetween(event.startDate!, event.endDate!)) : 0;
  const length = Math.max(0, event.endsAt.getTime() - event.startsAt.getTime());
  const startWall = wallClock(event.startsAt, event.timezone);
  const firstDay = allDay ? event.startDate! : utcToDay(startWall);
  const clock = startWall - dayToUtc(firstDay);

  const make = (day: string): Occurrence => {
    if (allDay) {
      const endDate = addDays(day, span);
      return { key: day, start: startOfDay(day, viewZone), end: startOfDay(endDate, viewZone), startDate: day, endDate };
    }
    const start = day === firstDay ? event.startsAt : instantOfWall(dayToUtc(day) + clock, event.timezone);
    return { key: start.toISOString(), start, end: new Date(start.getTime() + length), startDate: null, endDate: null };
  };
  const touches = (one: Occurrence) => one.start < to && (one.end > from || (one.end.getTime() === one.start.getTime() && one.start >= from));
  const add = (one: Occurrence) => void (touches(one) && !event.exdates.includes(one.key) && out.push(one));

  const first = make(firstDay);
  add(first);
  if (!rule) return out;
  // Two days of room on each side covers any zone and any clock change.
  const room = 2 * DAY_MS;
  const skipTo = utcToDay(Math.max(0, from.getTime() - Math.max(length, span * DAY_MS) - room));
  const last = utcToDay(Math.min(to.getTime() + room, Date.UTC(LAST_YEAR, 11, 31)));
  let seen = 1;
  for (const day of ruleDays(rule, firstDay, skipTo, last)) {
    if (day <= firstDay) continue;
    if (rule.count && ++seen > rule.count) break;
    if (day < skipTo) continue;
    const one = make(day);
    if (rule.until && (rule.until.length === 10 ? day > rule.until : one.start.getTime() > Date.parse(rule.until))) break;
    if (one.start >= to) break;
    add(one);
    if (out.length >= limit) break;
  }
  return out;
}

/** When the last occurrence ends, or null when the event repeats for ever. Lets a query skip series that are over. */
export function repeatEnds(event: EventTimes): Date | null {
  const parsed = event.repeat ? parseRepeat(event.repeat) : null;
  if (!parsed?.ok) return event.endsAt;
  const { rule } = parsed;
  const length = event.endsAt.getTime() - event.startsAt.getTime();
  if (rule.until) return new Date((rule.until.length === 10 ? dayToUtc(rule.until) + 2 * DAY_MS : Date.parse(rule.until)) + Math.max(length, DAY_MS));
  if (!rule.count) return null;
  const all = occurrences({ ...event, exdates: [] }, new Date(event.startsAt.getTime() - DAY_MS), new Date(Date.UTC(LAST_YEAR, 11, 31)), event.timezone, MAX_REPEAT_COUNT);
  return all.at(-1)?.end ?? event.endsAt;
}

/** True when `key` names an occurrence the series really has (and that was not taken out). */
export function findOccurrence(event: EventTimes, key: string, viewZone: string): Occurrence | null {
  const at = isRealDay(key) ? startOfDay(key, viewZone) : new Date(key);
  if (Number.isNaN(at.getTime())) return null;
  return occurrences(event, new Date(at.getTime() - 1), new Date(at.getTime() + 1), viewZone, 50).find((one) => one.key === key) ?? null;
}
