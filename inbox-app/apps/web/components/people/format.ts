import type { Money } from "@app/db";

/** Words and numbers for the people and leads screens. Dates are always in the account's time zone. */

type When = Date | string | null | undefined;
const formats = new Map<string, Intl.DateTimeFormat>();
const format = (tz: string, options: Intl.DateTimeFormatOptions) => {
  const key = `${tz}|${JSON.stringify(options)}`;
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat("en-GB", { ...options, timeZone: tz }));
  return formats.get(key)!;
};
export const day = (at: When, tz: string) => (at ? format(tz, { day: "numeric", month: "short", year: "numeric" }).format(new Date(at)) : "–");
export const dayTime = (at: When, tz: string) => (at ? format(tz, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at)) : "–");
export const weekLabel = (at: Date | string) => format("UTC", { day: "numeric", month: "short" }).format(new Date(at));
/** A calendar day that has no time zone, such as the date of a next step. */
export const plainDay = (value: string) => format("UTC", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${value}T00:00:00Z`));
/** Today in the account's time zone, as YYYY-MM-DD. */
export const todayIn = (tz: string, now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export function daysSince(at: Date | string, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - new Date(at).getTime()) / 86_400_000));
  return days === 0 ? "since today" : `for ${plural(days, "day")}`;
}

export function money(cents: number | null, currency: string): string {
  if (cents === null) return "–";
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toLocaleString("en")}`;
  }
}
export const moneys = (list: Money) => (list.length ? list.map((entry) => money(entry.cents, entry.currency)).join(" + ") : "–");
export const personName = (person: { name: string | null; email: string }) => person.name || person.email;
