import { calendarKind } from "./calendar";
import { isAutomatedMail } from "./cleanup";
import { DAY_MS, daysBetween, instantAt, isClockTime, isRealDay, MINUTE_MS, startOfDay } from "./calendar-time";
import { weekdayOf } from "./digest";
import { occurrences, parseRepeat } from "./calendar-recurrence";
import { addDays } from "./digest";
import { isListMail } from "./headers";
import { notifyText } from "./notify-format";
import type { Message } from "./types";

/**
 * Tasks: the pure part. When a reminder goes out, when a repeating task comes
 * next, which emails may be read for suggestions, and whether the words a
 * suggestion quotes are really in the email. Dates are the mailbox's own
 * calendar dates; only the reminder is an instant.
 */

export const TASK_STATUSES = ["todo", "doing", "waiting", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", doing: "Doing", waiting: "Waiting", done: "Done" };

export const TASK_PRIORITIES = ["high", "normal", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = { high: "High", normal: "Normal", low: "Low" };

export const TASK_REMINDERS = ["none", "morning", "at", "hour", "day_before", "custom"] as const;
export type TaskReminder = (typeof TASK_REMINDERS)[number];
/** `time` is the hour for reminders that have none of their own, from the task settings. */
export const taskReminderLabel = (kind: TaskReminder, time = "09:00"): string =>
  ({ none: "No reminder", morning: `On the day, at ${time}`, at: "At the time it is due", hour: "One hour before", day_before: `The day before, at ${time}`, custom: "At a time you choose" })[kind];

export type ReminderInput = { remind: TaskReminder; dueDay: string | null; dueTime: string | null; remindDay?: string | null; remindTime?: string | null };

/** Why a reminder cannot be worked out, in words for the form, or null. */
export function reminderProblem(input: ReminderInput): string | null {
  if (input.remind === "none") return null;
  if (input.remind === "custom") return isRealDay(input.remindDay) && isClockTime(input.remindTime) ? null : "Choose the day and time of the reminder.";
  if (!input.dueDay) return "Give the task a due date first, or choose a time for the reminder.";
  if ((input.remind === "at" || input.remind === "hour") && !input.dueTime) return "Give the task a due time first, or choose another reminder.";
  return null;
}

/**
 * The instant of a reminder. Worked out from clock readings in the mailbox's
 * zone, so 09:00 is 09:00 on both sides of a clock change; "one hour before"
 * is sixty real minutes.
 */
export function reminderInstant(input: ReminderInput, zone: string, morning = "09:00"): Date | null {
  if (input.remind === "none" || reminderProblem(input)) return null;
  if (input.remind === "custom") return instantAt(input.remindDay!, input.remindTime!, zone);
  if (input.remind === "morning") return instantAt(input.dueDay!, morning, zone);
  if (input.remind === "day_before") return instantAt(addDays(input.dueDay!, -1), morning, zone);
  const due = instantAt(input.dueDay!, input.dueTime!, zone);
  return input.remind === "hour" ? new Date(due.getTime() - 60 * MINUTE_MS) : due;
}

/**
 * The next date of a repeating task, or null when the series is over. It is
 * after the task's own date in the series and after today, so a task finished
 * late is not followed by a pile of dates that have passed.
 */
export function nextTaskDay(series: { repeat: string; start: string; day: string }, today: string): string | null {
  const after = series.day > today ? series.day : today;
  // The dates are plain dates, so any zone gives the same answer: UTC has no clock changes to think about.
  const event = { allDay: true, startsAt: startOfDay(series.start, "UTC"), endsAt: startOfDay(addDays(series.start, 1), "UTC"), startDate: series.start, endDate: addDays(series.start, 1), timezone: "UTC", repeat: series.repeat, exdates: [] };
  const from = startOfDay(addDays(after, 1), "UTC");
  return occurrences(event, from, new Date(from.getTime() + 36_600 * DAY_MS), "UTC", 1)[0]?.startDate ?? null;
}

export const repeatProblem = (repeat: string): string | null => { const parsed = parseRepeat(repeat); return parsed.ok ? null : parsed.error; };

/** "Overdue by 3 days", "Today", "Tomorrow", or null when the date itself says enough. */
export function dueWords(day: string, today: string): string | null {
  const days = daysBetween(today, day);
  if (days < 0) return days === -1 ? "Overdue by 1 day" : `Overdue by ${-days} days`;
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : null;
}

/** The title of a task made for an email. Only `{subject}` and `{sender}` are replaced; the rest is the user's own text. */
export function taskTitle(pattern: string | null | undefined, email: { subject: string; from: { name?: string; email: string } }): string {
  const sender = notifyText(email.from.name, 80) || notifyText(email.from.email, 80);
  const subject = notifyText(email.subject, 160);
  const own = notifyText(pattern, 200);
  if (!own) return subject || `Email from ${sender}`;
  // In one pass, so that a subject holding "{sender}" stays as it is.
  return notifyText(own.replace(/\{(subject|sender)\}/gi, (_all, name: string) => (name.toLowerCase() === "subject" ? subject || "(no subject)" : sender)), 200);
}

// ---- suggestions ----

/** Why an email is never read for suggestions, or null when it may be. No model is asked about these. */
export function noSuggestionReason(message: Pick<Message, "from" | "headers" | "isOutbound" | "bodyText" | "subject">): string | null {
  if (message.isOutbound) return "You sent it";
  if (isListMail(message)) return "A newsletter or mailing list";
  if (isAutomatedMail(message)) return "Sent by a machine";
  if (calendarKind(message)) return "Calendar mail";
  if (freshText(message.bodyText).length < 10) return "It has no text of its own";
  return null;
}

/** What the sender wrote this time: without quoted lines and without everything under "… wrote:" when a quote follows. */
export function freshText(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const quoted = (line: string | undefined) => /^\s*>/.test(line ?? "");
  const cut = lines.findIndex((line, index) => (/\bwrote:\s*$/i.test(line) && lines.slice(index + 1).some(quoted)) || /^-{2,}\s*(original message|forwarded message)\s*-{2,}\s*$/i.test(line));
  return (cut >= 0 ? lines.slice(0, cut) : lines).filter((line) => !quoted(line)).join("\n").trim();
}

const plain = (text: string) =>
  notifyText(text, 100_000).normalize("NFKC").toLowerCase().replace(/[‘’‚‛′`´]/g, "'").replace(/[“”„‟″«»]/g, '"').replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim();
const trimmed = (text: string) => plain(text).replace(/^["'.… ]+|["'.… ]+$/g, "");

/** True when these words really are in the text. Only spaces, letter case and the style of quotes and dashes may differ. */
export function hasWords(text: string, words: string, min = 8): boolean {
  const wanted = trimmed(words);
  return wanted.length >= min && plain(text).includes(wanted);
}

/** Names of the days, Sunday first, in the languages the app reads best. */
const DAY_NAMES = ["sunday|sonntag|domingo|dimanche", "monday|montag|lunes|lundi", "tuesday|dienstag|martes|mardi", "wednesday|mittwoch|miércoles|mercredi", "thursday|donnerstag|jueves|jeudi", "friday|freitag|viernes|vendredi", "saturday|samstag|sonnabend|sábado|samedi"];
/** False when the words name one day of the week and the date falls on another: models miscount days. */
export function fitsWeekday(words: string, day: string): boolean {
  const named = DAY_NAMES.flatMap((names, index) => (new RegExp(`(^|[^\\p{L}])(${names})(?!\\p{L})`, "iu").test(words) ? [index] : []));
  return named.length !== 1 || named[0] === weekdayOf(day);
}

export type SuggestedTask = { title: string; quote: string; dueDay: string | null; dueWords: string | null };
export const MAX_SUGGESTIONS = 3;

/**
 * What survives of a model's answer. A suggestion whose quote is not in the
 * email is dropped, and a date is kept only with the words it was read from.
 * Anything else the answer may hold (a person, a project) is not looked at.
 */
export function checkSuggestions(answer: { title: string; quote: string; due?: string | null; due_words?: string | null }[], message: Pick<Message, "subject" | "bodyText">, today: string): { kept: SuggestedTask[]; dropped: number } {
  const text = `${message.subject}\n${freshText(message.bodyText)}`;
  const kept: SuggestedTask[] = [];
  let dropped = 0;
  for (const item of answer) {
    const title = notifyText(item.title.replace(/\b(https?:\/\/|www\.)\S+/gi, ""), 140);
    const quote = notifyText(item.quote, 300).replace(/…$/, "");
    if (!title || !hasWords(text, quote)) { dropped++; continue; }
    if (kept.length >= MAX_SUGGESTIONS || kept.some((one) => plain(one.quote) === plain(quote) || plain(one.title) === plain(title))) continue;
    const words = notifyText(item.due_words, 80);
    const day = item.due?.trim() ?? "";
    const dated = isRealDay(day) && day >= today && daysBetween(today, day) <= 730 && hasWords(text, words, 2) && fitsWeekday(words, day);
    kept.push({ title, quote, dueDay: dated ? day : null, dueWords: dated ? words : null });
  }
  return { kept, dropped };
}
