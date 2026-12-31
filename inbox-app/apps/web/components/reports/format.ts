import { formatDay, formatDuration, type Spread } from "@app/core";

const plain = new Intl.NumberFormat("en");
const short = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
export const count = (value: number) => plain.format(Math.round(value));
export const oneDecimal = (value: number) => short.format(value);
export const percent = (value: number) => `${short.format(value)}%`;
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** "4 Mar" for an axis or a table; the year is in the coverage line below. */
export const shortDay = (day: string) => formatDay(day).split(" ").slice(1, 3).join(" ");
export const monthName = (day: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
/** A moment in the account's time zone, whatever computer it is read on. */
export const when = (at: Date, timezone: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(at);
export const dayOf = (at: Date, timezone: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: timezone }).format(at);

/** The median, or "–" with the reason for screen readers in the column's note. */
export const middle = (spread: Spread, working: boolean) => (spread.enough ? formatDuration(spread.median!, working) : "not enough yet");
export const half = (spread: Spread, working: boolean) => (spread.enough ? `${formatDuration(spread.low!, working)} to ${formatDuration(spread.high!, working)}` : "");

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const personHref = (email: string) => `/reports/people/${encodeURIComponent(email)}`;
export const companyHref = (domain: string) => `/reports/companies/${encodeURIComponent(domain)}`;
export const threadHref = (threadId: string) => `/mail/thread/${encodeURIComponent(threadId)}`;
/** Addresses arrive percent-encoded in the path. A broken one is simply nobody. */
export function fromPath(value: string): string { try { return decodeURIComponent(value); } catch { return value; } }
