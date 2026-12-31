// Words and small sums for delayed actions. Plain functions: usable in server and client components, and tested on their own.
import { describeAction } from "@/lib/labels";

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** "2 days", "1 day and 3 hours", "45 minutes". */
export function describeDelay(minutes: number): string {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const parts = [days && plural(days, "day"), hours && plural(hours, "hour"), rest && plural(rest, "minute")].filter(Boolean) as string[];
  return parts.slice(0, 2).join(" and ") || "0 minutes";
}

const CONDITION: Record<string, string> = { replied: "you reply", starred: "you star the email", read: "the email is read" };
const or = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

/** "you reply or you star the email", or null when nothing cancels it. */
export const describeCancelIf = (conditions: string[]): string | null => (conditions.length ? or(conditions.map((condition) => CONDITION[condition] ?? condition)) : null);

/** "Runs in 2 days unless you reply", for something that has not started waiting yet. */
export function describePlan(minutes: number, conditions: string[], verb = "Runs"): string {
  const unless = describeCancelIf(conditions);
  return `${verb} in ${describeDelay(minutes)}${unless ? ` unless ${unless}` : ""}`;
}

export const actionName = (action: { type: string; params: Record<string, string> }) => describeAction(action.type, action.params);
/** Who an action writes to, or null when nothing is sent. */
export const recipientOf = (action: { type: string; tier: number; params: Record<string, string>; fromEmail: string }): string | null =>
  action.tier < 2 ? null : action.type === "reply" ? action.fromEmail : (action.params.to ?? null);

/** Why it did not run, or what went wrong. Null when it simply ran. */
export const outcomeOf = (action: { status: string; error: string | null; reason: string }): string | null => action.error ?? (action.status === "cancelled" ? action.reason : null);

/** A day as YYYY-MM-DD in a time zone (the reader's own when undefined). */
export const dayOf = (iso: string | Date, timeZone?: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** "Today", "Tomorrow" or "Fri, 1 Jan 2027". */
export function dayLabel(day: string, today: string | null): string {
  if (today && day === today) return "Today";
  const date = new Date(`${day}T00:00:00Z`);
  if (today && date.getTime() - Date.parse(`${today}T00:00:00Z`) === 86_400_000) return "Tomorrow";
  return new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date);
}

/** Groups items, already in order, by the day of a time. */
export function groupByDay<T>(items: T[], at: (item: T) => string, timeZone?: string): { day: string; items: T[] }[] {
  const groups: { day: string; items: T[] }[] = [];
  for (const item of items) {
    const day = dayOf(at(item), timeZone);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(item);
  }
  return groups;
}
