import { addDays, DAY_MS, dayLabel, daysBetween, dayToUtc, rangeLabel, wallParts, allDayLabel } from "@app/core";
import type { EventOccurrence } from "@app/db";

/** Turns occurrences into what the views draw. Pure; all times are clock readings in the zone shown. */

export type ViewItem = {
  key: string;
  href: string;
  title: string;
  color: number;
  calendar: string;
  tentative: boolean;
  /** "09:00", or null for the whole day. */
  time: string | null;
  /** "09:00–10:00", "from 23:30" when it goes past midnight, or null for the whole day. */
  clock: string | null;
  /** The full date and time in words. */
  when: string;
  location: string;
  firstDay: string;
  lastDay: string;
};
/** A block in a day column: minutes from midnight, and its place among those beside it. */
export type Block = ViewItem & { from: number; to: number; lane: number; lanes: number };
/** A bar across the top of a week: which column it starts in, how many it covers, and its row. */
export type Bar = ViewItem & { column: number; span: number; row: number; before: boolean; after: boolean };

export const eventHref = (one: EventOccurrence) => `/calendar/events/${encodeURIComponent(one.event.id)}${one.event.repeat ? `?on=${encodeURIComponent(one.key)}` : ""}`;

export function toItem(one: EventOccurrence, zone: string): ViewItem {
  const start = wallParts(one.start, zone);
  // Something that ends at midnight does not reach into the next day.
  const end = wallParts(new Date(Math.max(one.start.getTime(), one.end.getTime() - 1)), zone);
  const whole = one.startDate !== null && one.endDate !== null;
  return {
    key: `${one.event.id}|${one.key}`, href: eventHref(one), title: one.event.title, color: one.event.color, calendar: one.event.calendarName, tentative: one.event.tentative, location: one.event.location,
    time: whole ? null : start.time, clock: whole ? null : start.day === end.day ? `${start.time}–${wallParts(one.end, zone).time}` : `from ${start.time}`, when: whole ? allDayLabel(one.startDate!, one.endDate!) : rangeLabel(one.start, one.end, zone), firstDay: whole ? one.startDate! : start.day, lastDay: whole ? addDays(one.endDate!, -1) : end.day,
  };
}

/** Whole days, and anything a day long or longer, go across the top. */
const across = (one: EventOccurrence) => one.startDate !== null || one.end.getTime() - one.start.getTime() >= DAY_MS;

export function bars(all: readonly EventOccurrence[], days: readonly string[], zone: string, everything = false): Bar[] {
  const first = days[0]!;
  const last = days.at(-1)!;
  const rows: string[] = [];
  return all.filter((one) => everything || across(one)).map((one) => toItem(one, zone)).filter((item) => item.lastDay >= first && item.firstDay <= last)
    .sort((a, b) => a.firstDay.localeCompare(b.firstDay) || daysBetween(b.firstDay, b.lastDay) - daysBetween(a.firstDay, a.lastDay) || (a.time ?? "").localeCompare(b.time ?? ""))
    .map((item) => {
      const from = item.firstDay < first ? first : item.firstDay;
      const to = item.lastDay > last ? last : item.lastDay;
      let row = rows.findIndex((busyUntil) => busyUntil < from);
      if (row < 0) row = rows.length;
      rows[row] = to;
      return { ...item, column: daysBetween(first, from), span: daysBetween(from, to) + 1, row, before: item.firstDay < first, after: item.lastDay > last };
    });
}

const SHORTEST = 20;
/** The blocks of one day, side by side where they overlap. */
export function blocks(all: readonly EventOccurrence[], day: string, zone: string): Block[] {
  const placed: Block[] = [];
  for (const one of all) {
    if (across(one)) continue;
    const item = toItem(one, zone);
    if (item.firstDay > day || item.lastDay < day) continue;
    const from = item.firstDay < day ? 0 : wallParts(one.start, zone).minutes;
    const end = wallParts(one.end, zone);
    const to = end.day > day ? 1440 : end.minutes;
    // When the clocks go back an event can seem to end before it starts; it still gets its place.
    placed.push({ ...item, from: Math.min(from, 1440 - SHORTEST), to: Math.min(1440, Math.max(to, from + SHORTEST)), lane: 0, lanes: 1 });
  }
  placed.sort((a, b) => a.from - b.from || b.to - a.to || a.key.localeCompare(b.key));
  let group: Block[] = [];
  let until = -1;
  const close = () => { const lanes = Math.max(0, ...group.map((block) => block.lane + 1)); for (const block of group) block.lanes = lanes; group = []; };
  for (const block of placed) {
    if (block.from >= until) close();
    const taken = new Set(group.filter((other) => other.to > block.from).map((other) => other.lane));
    while (taken.has(block.lane)) block.lane++;
    group.push(block);
    until = Math.max(until, block.to);
  }
  close();
  return placed;
}

/** The hours worth drawing: the usual day, and whatever lies outside it. */
export function hourRange(columns: readonly Block[][]): { first: number; last: number } {
  const every = columns.flat();
  return { first: Math.min(7, ...every.map((block) => Math.floor(block.from / 60))), last: Math.max(20, ...every.map((block) => Math.ceil(block.to / 60))) };
}

export const weekTitle = (days: readonly string[]) => `${dayLabel(days[0]!, days[0]!.slice(0, 4) !== days.at(-1)!.slice(0, 4))} to ${dayLabel(days.at(-1)!)}`;
export const weekdayName = (day: string) => dayLabel(day).slice(0, 3);
export const dayNumber = (day: string) => new Date(dayToUtc(day)).getUTCDate();
