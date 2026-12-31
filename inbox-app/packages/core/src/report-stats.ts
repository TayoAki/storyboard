/** Numbers for the email reports. Pure. */

/** Fewest answers before a middle value and its spread are shown for the whole mailbox. */
export const MIN_REPLIES = 10;
/** The same for one person, company, category or week. Below it: "not enough yet". */
export const MIN_REPLIES_ONE = 5;
/** Fewest emails, and whole days, before a day or hour is called the busiest. */
export const MIN_BUSY_EMAILS = 50;
export const MIN_BUSY_DAYS = 14;
/** A change is given in percent only when the earlier figure is at least this large. */
export const MIN_CHANGE_BASE = 20;

/** The value a share of the sorted values lie below, between two values where it falls between them (as SQL's percentile_cont). */
export function quantile(sorted: readonly number[], share: number): number | null {
  if (sorted.length === 0) return null;
  const at = (sorted.length - 1) * share;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
}

export type Spread = {
  /** How many values this rests on. */
  n: number;
  /** False when there are too few to say anything: every figure below is then null. */
  enough: boolean;
  median: number | null;
  /** The middle half lies between these two. */
  low: number | null;
  high: number | null;
  /** Nine in ten are at or below this. */
  most: number | null;
};

/** The middle value and spread. There is no average anywhere in the reports: a few very late answers would decide it. */
export function spreadOf(values: readonly number[], least = MIN_REPLIES): Spread {
  const n = values.length;
  if (n < least || n === 0) return { n, enough: false, median: null, low: null, high: null, most: null };
  const sorted = [...values].sort((a, b) => a - b);
  return { n, enough: true, median: quantile(sorted, 0.5), low: quantile(sorted, 0.25), high: quantile(sorted, 0.75), most: quantile(sorted, 0.9) };
}

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;
export const REPLY_BUCKETS = [
  { label: "Under 15 min", below: 15 * MINUTE },
  { label: "15 min to 1 h", below: HOUR },
  { label: "1 to 4 h", below: 4 * HOUR },
  { label: "4 to 24 h", below: DAY },
  { label: "1 to 3 days", below: 3 * DAY },
  { label: "3 to 7 days", below: 7 * DAY },
  { label: "Over 7 days", below: Infinity },
] as const;
/** For working time, where a day is not 24 hours. */
export const WORK_BUCKETS = [
  { label: "Under 15 min", below: 15 * MINUTE },
  { label: "15 min to 1 h", below: HOUR },
  { label: "1 to 4 h", below: 4 * HOUR },
  { label: "4 to 8 h", below: 8 * HOUR },
  { label: "8 to 16 h", below: 16 * HOUR },
  { label: "16 to 40 h", below: 40 * HOUR },
  { label: "Over 40 h", below: Infinity },
] as const;

export function bucketed(values: readonly number[], buckets: readonly { label: string; below: number }[]): { label: string; value: number }[] {
  const counts = buckets.map(() => 0);
  for (const value of values) counts[buckets.findIndex((bucket) => value < bucket.below)]!++;
  return buckets.map((bucket, index) => ({ label: bucket.label, value: counts[index]! }));
}

/**
 * "4 min", "2 h 15 min", "3 days 4 h". Working time is never turned into days,
 * because a working day is not 24 hours.
 */
export function formatDuration(seconds: number, working = false): string {
  if (seconds < 60) return "under 1 min";
  let minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 600) minutes = Math.round(minutes / 60) * 60; // from 10 hours on, minutes say nothing
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (working || hours < 48) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const left = hours % 24;
  return left && days < 10 ? `${days} days ${left} h` : `${days} days`;
}

/** A change between two counts. `percent` is null when the earlier one is too small for a percentage to mean anything. */
export function changeOf(now: number, before: number): { diff: number; percent: number | null } {
  return { diff: now - before, percent: before >= MIN_CHANGE_BASE ? ((now - before) / before) * 100 : null };
}

const cell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  // Spreadsheets run text that starts like a formula. Addresses and names come from strangers.
  const safe = /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const reportCsv = (head: string[], rows: (string | number | null | undefined)[][]): string => [head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
