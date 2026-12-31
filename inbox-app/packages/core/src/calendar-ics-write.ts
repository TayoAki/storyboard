import { compactDay, compactInstant, icsLocal, type IcsEvent } from "./calendar-ics";
import { DAY_MS, MINUTE_MS, utcToDay, zoneChanges, zoneOffset } from "./calendar-time";

/** Writes .ics files other calendars can read. */

export const escapeIcs = (text: string) => text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/** A parameter value cannot hold quotes or line breaks at all. */
const parameter = (text: string) => `"${text.replace(/["\r\n\u0000-\u001f\u007f]/g, " ").trim()}"`;

/** Lines are at most 75 bytes; a longer one continues on the next after a space. Never cuts inside a character. */
export function foldLine(line: string): string {
  const bytes = (char: string) => new TextEncoder().encode(char).length;
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const next = bytes(char);
    if (size + next > 75) {
      out.push(current);
      current = " ";
      size = 1;
    }
    current += char;
    size += next;
  }
  out.push(current);
  return out.join("\r\n");
}

const offsetText = (offset: number) => {
  const minutes = Math.round(Math.abs(offset) / MINUTE_MS);
  return `${offset < 0 ? "-" : "+"}${String(Math.floor(minutes / 60)).padStart(2, "0")}${String(minutes % 60).padStart(2, "0")}`;
};
const wallText = (time: number) => new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, "");

/** A zone written out change by change for the years the events need. */
function zoneBlock(zone: string, from: Date, to: Date): string[] {
  const start = new Date(from.getTime() - 400 * DAY_MS);
  const first = zoneOffset(start, zone);
  const changes = zoneChanges(zone, start, to);
  const standard = Math.min(first, ...changes.map((change) => change.after));
  const part = (at: number, before: number, after: number) => {
    const kind = after > standard ? "DAYLIGHT" : "STANDARD";
    return [`BEGIN:${kind}`, `DTSTART:${wallText(at + before)}`, `TZOFFSETFROM:${offsetText(before)}`, `TZOFFSETTO:${offsetText(after)}`, `END:${kind}`];
  };
  return ["BEGIN:VTIMEZONE", `TZID:${zone}`, ...part(start.getTime(), first, first), ...changes.flatMap((change) => part(change.at.getTime(), change.before, change.after)), "END:VTIMEZONE"];
}

export type IcsOutput = Omit<IcsEvent, "tentative"> & { tentative?: boolean; updatedAt?: Date };

export function writeIcs(input: { name: string; events: readonly IcsOutput[]; now: Date }): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Inbox app//Calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeIcs(input.name)}`];
  // A single event is written in UTC, which every program reads the same way. A series needs its zone.
  const zoned = input.events.filter((event) => event.repeat && !event.allDay && event.timezone !== "UTC");
  const zones = new Map<string, Date>();
  for (const event of zoned) {
    const seen = zones.get(event.timezone);
    if (!seen || event.startsAt < seen) zones.set(event.timezone, event.startsAt);
  }
  const horizon = new Date(input.now.getTime() + 5 * 366 * DAY_MS);
  for (const [zone, first] of zones) lines.push(...zoneBlock(zone, first, new Date(Math.max(horizon.getTime(), first.getTime() + 5 * 366 * DAY_MS))));

  for (const event of input.events) {
    const inZone = zoned.includes(event);
    const at = (when: Date) => (inZone ? `;TZID=${event.timezone}:${icsLocal(when, event.timezone)}` : `:${compactInstant(when)}`);
    lines.push("BEGIN:VEVENT", `UID:${escapeIcs(event.uid)}`, `DTSTAMP:${compactInstant(event.updatedAt ?? input.now)}`);
    if (event.allDay) lines.push(`DTSTART;VALUE=DATE:${compactDay(event.startDate!)}`, `DTEND;VALUE=DATE:${compactDay(event.endDate!)}`);
    else lines.push(`DTSTART${at(event.startsAt)}`, `DTEND${at(event.endsAt)}`);
    if (event.repeat) lines.push(`RRULE:${event.repeat}`);
    for (const key of event.exdates) lines.push(key.length === 10 ? `EXDATE;VALUE=DATE:${compactDay(key)}` : `EXDATE${at(new Date(key))}`);
    if (event.occurrenceKey) lines.push(event.occurrenceKey.length === 10 ? `RECURRENCE-ID;VALUE=DATE:${compactDay(event.occurrenceKey)}` : `RECURRENCE-ID:${compactInstant(new Date(event.occurrenceKey))}`);
    lines.push(`SUMMARY:${escapeIcs(event.title)}`);
    if (event.location) lines.push(`LOCATION:${escapeIcs(event.location)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeIcs(event.description)}`);
    if (!event.busy) lines.push("TRANSP:TRANSPARENT");
    if (event.tentative) lines.push("STATUS:TENTATIVE");
    for (const person of event.attendees) lines.push(`${person.organizer ? "ORGANIZER" : "ATTENDEE"}${person.name ? `;CN=${parameter(person.name)}` : ""}:mailto:${person.email}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

/** The date a file was made, for its name. */
export const icsFilename = (name: string, now: Date) => `${name.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "calendar"}-${utcToDay(now.getTime())}.ics`;
