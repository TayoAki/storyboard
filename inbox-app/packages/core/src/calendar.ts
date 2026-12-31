import type { CalendarMark, Message, MessageHeaders } from "./types";

/**
 * Calendar mail, recognised from what calendar software puts in it: a
 * text/calendar part with its method, a calendar message class, or a calendar
 * server's own message id. A subject such as "Invitation: lunch" proves
 * nothing by itself; it is read only once one of those marks is there, to tell
 * an invitation from its update when the marks alone do not say.
 */

export type CalendarKind = "invite" | "update" | "cancellation" | "reply";
export const CALENDAR_KINDS = ["invite", "update", "cancellation", "reply"] as const satisfies readonly CalendarKind[];
/** What a rule's `calendar` condition may hold. "any" also covers calendar mail of no known kind, such as a reminder. */
export const CALENDAR_CHOICES = [...CALENDAR_KINDS, "any"] as const;

type Pair = { name: string; value: string };

/**
 * The calendar marks in raw headers. Every `Content-Type` is looked at, not
 * only the first, so a provider can pass the headers of an email's parts along
 * with its own: the calendar part usually sits inside a multipart email.
 */
export function calendarMark(pairs: Pair[]): CalendarMark | undefined {
  const all = (name: string) => pairs.filter((pair) => String(pair?.name ?? "").toLowerCase() === name).map((pair) => String(pair.value ?? "").trim());
  const part = all("content-type").find((value) => /^text\/calendar\b/i.test(value) || /^application\/ics\b/i.test(value));
  if (part) {
    const method = /;\s*method\s*=\s*"?([a-z-]+)/i.exec(part)?.[1]?.toLowerCase();
    return method ? { method } : {};
  }
  if (all("content-class").some((value) => /^urn:content-classes:calendarmessage$/i.test(value))) return {};
  // Google Calendar sends in the organiser's name, but its server names itself here.
  if (all("message-id").some((value) => /^<calendar-[\w-]+@google\.com>$/i.test(value))) return {};
  if (all("sender").some((value) => /(?:^|<)calendar-notification@google\.com>?$/i.test(value))) return {};
  return undefined;
}

/** The marks in calendar data that arrived as part of the text. Lines of a quoted or forwarded message do not count. */
function markInText(bodyText: string): CalendarMark | undefined {
  const start = /^BEGIN:VCALENDAR[ \t]*$/m.exec(bodyText);
  if (!start) return undefined;
  const block = bodyText.slice(start.index, start.index + 60_000);
  if (!/^BEGIN:VEVENT[ \t]*\r?$/m.test(block)) return undefined;
  const method = /^METHOD:([A-Za-z-]+)[ \t]*\r?$/m.exec(block)?.[1]?.toLowerCase();
  const sequence = /^SEQUENCE:(\d{1,9})[ \t]*\r?$/m.exec(block)?.[1];
  return { ...(method ? { method } : {}), ...(sequence ? { sequence: Number(sequence) } : {}) };
}

const SUBJECT: [RegExp, CalendarKind][] = [
  [/^(?:updated invitation|updated event)\b/i, "update"],
  [/^(?:cancell?ed(?: event)?)\s*:/i, "cancellation"],
  [/^(?:accepted|declined|tentative(?:ly accepted)?|new time proposed)\s*:/i, "reply"],
  [/^invitation\b/i, "invite"],
];
const fromSubject = (subject: string) => SUBJECT.find(([pattern]) => pattern.test(subject.trim()))?.[1];

/** What sort of calendar mail it is: null when it is none, "other" when the marks are there but do not say which sort. */
export function calendarKind(message: Pick<Message, "headers" | "bodyText" | "subject">): CalendarKind | "other" | null {
  const text = message.headers?.calendar?.method && message.headers.calendar.sequence !== undefined ? undefined : markInText(message.bodyText);
  if (!message.headers?.calendar && !text) return null;
  const { method, sequence } = { ...text, ...message.headers?.calendar } satisfies NonNullable<MessageHeaders["calendar"]>;
  switch (method) {
    case "request":
      if (sequence !== undefined) return sequence > 0 ? "update" : "invite";
      return fromSubject(message.subject) === "update" ? "update" : "invite";
    case "add":
      return "update";
    case "cancel":
      return "cancellation";
    case "reply":
    case "counter":
      return "reply";
    case "publish":
    case "refresh":
    case "declinecounter":
      return "other";
    default:
      return fromSubject(message.subject) ?? "other";
  }
}

/** Does it fit a rule's `calendar` condition? */
export function calendarMatches(wanted: string, message: Pick<Message, "headers" | "bodyText" | "subject">): boolean {
  const kind = calendarKind(message);
  if (!kind) return false;
  return wanted.split(/[,|]/).map((part) => part.trim().toLowerCase()).some((part) => part === "any" || part === kind);
}
