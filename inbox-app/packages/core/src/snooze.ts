import { addDays, localDay, weekdayOf, zonedTimeToUtc } from "./digest";

/** The ready-made times to put a conversation aside until, in the account's time zone. */
export const SNOOZE_CHOICES = [
  { id: "later", label: "Later today", hint: "in three hours" },
  { id: "tomorrow", label: "Tomorrow", hint: "8:00" },
  { id: "weekend", label: "This weekend", hint: "Saturday, 9:00" },
  { id: "week", label: "Next week", hint: "Monday, 8:00" },
] as const;
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number]["id"];
export const isSnoozeChoice = (value: unknown): value is SnoozeChoice => SNOOZE_CHOICES.some((choice) => choice.id === value);

export const SNOOZE_LIMIT_DAYS = 366;

/** The next such day after today: on a Saturday, "this weekend" is the one a week on. */
function nextDay(today: string, weekday: number): string {
  for (let ahead = 1; ahead <= 7; ahead++) if (weekdayOf(addDays(today, ahead)) === weekday) return addDays(today, ahead);
  return addDays(today, 7);
}

export function snoozeUntil(choice: SnoozeChoice, now: Date, timezone: string): Date {
  const today = localDay(now, timezone);
  switch (choice) {
    case "later": return new Date(Math.ceil((now.getTime() + 3 * 3_600_000) / 60_000) * 60_000);
    case "tomorrow": return zonedTimeToUtc(addDays(today, 1), "08:00", timezone);
    case "weekend": return zonedTimeToUtc(nextDay(today, 6), "09:00", timezone);
    case "week": return zonedTimeToUtc(nextDay(today, 1), "08:00", timezone);
  }
}

/** Why a chosen moment cannot be used, or null. */
export function snoozeProblem(until: Date, now: Date): string | null {
  if (Number.isNaN(until.getTime())) return "Choose a day and a time.";
  if (until.getTime() < now.getTime() + 60_000) return "Choose a time that has not passed yet.";
  if (until.getTime() > now.getTime() + SNOOZE_LIMIT_DAYS * 86_400_000) return "Choose a time within the next year.";
  return null;
}
