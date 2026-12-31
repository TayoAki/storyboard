import { addDays } from "./digest";
import { dayLabel } from "./calendar-time";
import { plainText } from "./calendar-text";

/** Names of meetings, limits, and the text of a follow-up email. Pure. */

export const MEETING_LIMITS = { title: 200, note: 50_000, line: 500, agendaItems: 40, templates: 50, templateName: 80, people: 100 } as const;

/**
 * How a meeting is named in an address: "mtg_…" once something was written
 * down for it, or the calendar event and which date of it. One date of a
 * repeating event is named by its occurrence key; a single event has none.
 */
export type MeetingRef = { kind: "meeting"; id: string } | { kind: "event"; eventId: string; key: string };
export function parseMeetingRef(text: string): MeetingRef | null {
  if (text.length > 200) return null;
  if (/^mtg_[\w-]+$/.test(text)) return { kind: "meeting", id: text };
  const match = /^(evt_[\w-]+)(?:~(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?))?$/.exec(text);
  return match ? { kind: "event", eventId: match[1]!, key: match[2] ?? "" } : null;
}
export const eventMeetingRef = (eventId: string, key: string): string => (key ? `${eventId}~${key}` : eventId);
export const meetingHref = (ref: string, page = ""): string => `/meetings/${encodeURIComponent(ref)}${page ? `/${page}` : ""}`;

/** "due today", "2 days late". `today` and `due` are dates in the account's time zone. */
export function dueLabel(due: string, today: string): { text: string; late: boolean; soon: boolean } {
  if (due === today) return { text: "Due today", late: false, soon: true };
  if (due === addDays(today, 1)) return { text: "Due tomorrow", late: false, soon: true };
  if (due < today) {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
    return { text: `${days} ${days === 1 ? "day" : "days"} late`, late: true, soon: false };
  }
  return { text: `Due ${dayLabel(due, due.slice(0, 4) !== today.slice(0, 4))}`, late: false, soon: false };
}

/** An agenda typed as lines. "Budget (10 min)" or "Budget - 10m" carries its minutes. */
export function parseAgendaLines(text: string): { text: string; minutes: number | null }[] {
  return text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, "").trim()).filter(Boolean).slice(0, MEETING_LIMITS.agendaItems).map((line) => {
    const match = /^(.*\S)\s*(?:[-–(]\s*)(\d{1,3})\s*(?:m|min|mins|minutes)\.?\s*\)?$/i.exec(line);
    const minutes = match ? Number(match[2]) : null;
    return minutes !== null && minutes >= 1 && minutes <= 480 ? { text: match![1]!.slice(0, MEETING_LIMITS.line), minutes } : { text: line.slice(0, MEETING_LIMITS.line), minutes: null };
  });
}
export const agendaToLines = (items: readonly { text: string; minutes: number | null }[]): string => items.map((item) => (item.minutes ? `${item.text} (${item.minutes} min)` : item.text)).join("\n");

/**
 * What a follow-up email may be written from: what the person wrote down
 * themselves. There is deliberately no field here for the preparation brief or
 * any email, so one person's mail cannot reach another through it.
 */
export type FollowUpInput = {
  title: string;
  /** "Thu 31 Dec 2026". */
  day: string;
  decisions: readonly string[];
  actions: readonly { text: string; owner: string; due: string | null }[];
  notes: readonly string[];
  signOff: string;
};
export function composeFollowUp(input: FollowUpInput): { subject: string; body: string } {
  const list = (items: readonly string[]) => items.map((item) => `- ${plainText(item, 1_000).replace(/\s*\n\s*/g, " ")}`).join("\n");
  const parts = [
    "Hello,",
    `Thank you for your time in “${input.title}” on ${input.day}.${input.decisions.length || input.actions.length || input.notes.length ? " Here is what I noted." : ""}`,
    ...(input.decisions.length ? [`What we decided:\n${list(input.decisions)}`] : []),
    ...(input.actions.length ? [`Next steps:\n${list(input.actions.map((action) => `${action.owner}: ${action.text}${action.due ? ` (by ${dayLabel(action.due)})` : ""}`))}`] : []),
    ...(input.notes.length ? [`Notes:\n${input.notes.map((note) => plainText(note, MEETING_LIMITS.note)).join("\n\n")}`] : []),
    "Please tell me if I got something wrong.",
    `Best regards${input.signOff ? `,\n${input.signOff}` : ""}`,
  ];
  return { subject: `After our meeting: ${input.title}`.slice(0, 300), body: parts.join("\n\n") };
}
