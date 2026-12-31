/** Pure date helpers for DateRangePicker and DateTimePicker. Days are "YYYY-MM-DD" strings in the reader's own calendar; no time zones are converted here. */

export type DateRange = { from: string; to: string };
export type RangePreset = { id: string; label: string; range: (today: string) => DateRange };

const pad = (value: number) => String(value).padStart(2, "0");

/** A Date's calendar day in its local time zone. */
export function toDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Moves a day by whole days, across months and years. */
export function addDays(day: string, amount: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const moved = new Date(Date.UTC(year, month - 1, date + amount));
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/** Whole days from `from` to `to`, counting both ends: a single day is 1. */
export function daysInRange(range: DateRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1;
}

export const RANGE_PRESETS: RangePreset[] = [
  { id: "today", label: "Today", range: (today) => ({ from: today, to: today }) },
  { id: "7d", label: "Last 7 days", range: (today) => ({ from: addDays(today, -6), to: today }) },
  { id: "30d", label: "Last 30 days", range: (today) => ({ from: addDays(today, -29), to: today }) },
  { id: "month", label: "This month", range: (today) => ({ from: `${today.slice(0, 8)}01`, to: today }) },
  { id: "90d", label: "Last 90 days", range: (today) => ({ from: addDays(today, -89), to: today }) },
];

/** The preset a range equals today, if any: used to tick the matching shortcut. */
export function matchPreset(range: DateRange | null, today: string, presets: RangePreset[] = RANGE_PRESETS): string | null {
  if (!range) return null;
  return presets.find((preset) => {
    const candidate = preset.range(today);
    return candidate.from === range.from && candidate.to === range.to;
  })?.id ?? null;
}

/** Why a typed range cannot be used, in plain words, or null when it is fine. */
export function rangeProblem(from: string, to: string, limits: { min?: string; max?: string; maxDays?: number } = {}): string | null {
  if (!isDay(from) || !isDay(to)) return "Choose a start and an end date.";
  if (from > to) return "The start date is after the end date.";
  if (limits.min && from < limits.min) return `The earliest date you can choose is ${formatDay(limits.min)}.`;
  if (limits.max && to > limits.max) return `The latest date you can choose is ${formatDay(limits.max)}.`;
  if (limits.maxDays && daysInRange({ from, to }) > limits.maxDays) return `Choose ${limits.maxDays} days or fewer.`;
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "3 Mar 2026". Written out by hand so the server and the browser print the same text. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return `${date} ${MONTHS[month - 1]} ${year}`;
}

/** "3 Mar 2026", "3 – 9 Mar 2026", "28 Feb – 3 Mar 2026" or "30 Dec 2025 – 2 Jan 2026". */
export function formatRange(range: DateRange): string {
  if (range.from === range.to) return formatDay(range.from);
  const [fromYear, fromMonth, fromDate] = range.from.split("-").map(Number) as [number, number, number];
  const [toYear, toMonth] = range.to.split("-").map(Number) as [number, number, number];
  if (fromYear !== toYear) return `${formatDay(range.from)} – ${formatDay(range.to)}`;
  if (fromMonth !== toMonth) return `${fromDate} ${MONTHS[fromMonth - 1]} – ${formatDay(range.to)}`;
  return `${fromDate} – ${formatDay(range.to)}`;
}

/** Splits "YYYY-MM-DDTHH:mm" (a local date-time, as <input type="datetime-local"> writes it) into its parts. */
export function splitDateTime(value: string | null | undefined): { day: string; time: string } {
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return match && isDay(match[1]) ? { day: match[1]!, time: match[2]! } : { day: "", time: "" };
}

/** Joins a day and a time back into "YYYY-MM-DDTHH:mm"; empty until both are set. */
export function joinDateTime(day: string, time: string): string {
  return isDay(day) && /^\d{2}:\d{2}$/.test(time) ? `${day}T${time}` : "";
}

/** A Date's local "YYYY-MM-DDTHH:mm". */
export function toLocalDateTime(date: Date): string {
  return `${toDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Why a local date-time cannot be used, or null. `min` and `max` are local date-times too. */
export function dateTimeProblem(value: string, limits: { min?: string; max?: string; required?: boolean } = {}): string | null {
  if (!value) return limits.required ? "Choose a date and a time." : null;
  if (limits.min && value < limits.min) return "Choose a later time.";
  if (limits.max && value > limits.max) return "Choose an earlier time.";
  return null;
}
