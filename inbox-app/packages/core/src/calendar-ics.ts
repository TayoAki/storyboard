import { addDays } from "./digest";
import { describeRepeat, parseRepeat } from "./calendar-recurrence";
import { DAY_MS, dayToUtc, instantOfWall, isRealDay, knownZone, MINUTE_MS, startOfDay, wallParts } from "./calendar-time";
import { plainAddress, plainLine, plainText } from "./calendar-text";

/**
 * Reads .ics files. A file is hostile until shown otherwise: its size, line
 * count, number of events and nesting are limited, nothing in it is fetched
 * or run, and what is not understood is skipped with a reason the person can read.
 */

export const ICS_LIMITS = { bytes: 2_000_000, events: 2000, repeating: 500, lines: 200_000, attendees: 100, exdates: 500 } as const;

export type IcsEvent = {
  uid: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startsAt: Date;
  endsAt: Date;
  startDate: string | null;
  endDate: string | null;
  timezone: string;
  repeat: string | null;
  exdates: string[];
  /** Set on an entry that replaces one occurrence of the series with the same uid. */
  occurrenceKey: string | null;
  busy: boolean;
  tentative: boolean;
  attendees: { email: string; name: string; organizer: boolean }[];
};
export type IcsFile = { name: string; events: IcsEvent[]; skipped: { title: string; reason: string }[]; warnings: string[] };
export type IcsResult = { ok: true; file: IcsFile } | { ok: false; error: string };

type Property = { name: string; params: Record<string, string>; value: string };

function property(line: string): Property | null {
  // Name and parameters end at the first colon that is not inside quotes.
  let quoted = false;
  let colon = -1;
  const cuts: number[] = [];
  for (let i = 0; i < line.length && i < 2000; i++) {
    const char = line[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ";") cuts.push(i);
    else if (!quoted && char === ":") {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const head = [...cuts, colon].map((end, i) => line.slice(i === 0 ? 0 : cuts[i - 1]! + 1, end));
  const params: Record<string, string> = Object.create(null);
  for (const part of head.slice(1, 20)) {
    const at = part.indexOf("=");
    if (at > 0) params[part.slice(0, at).toUpperCase()] = part.slice(at + 1).replace(/^"|"$/g, "");
  }
  return { name: head[0]!.toUpperCase(), params, value: line.slice(colon + 1) };
}

const unescapeText = (text: string) => text.replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char));

/** Names Outlook and Exchange write for zones, for the ones people meet most. */
const WINDOWS_ZONES: Record<string, string> = {
  "gmt standard time": "Europe/London", "greenwich standard time": "Atlantic/Reykjavik", "w. europe standard time": "Europe/Berlin", "central europe standard time": "Europe/Budapest",
  "romance standard time": "Europe/Paris", "central european standard time": "Europe/Warsaw", "e. europe standard time": "Europe/Chisinau", "fle standard time": "Europe/Kiev", "gtb standard time": "Europe/Bucharest",
  "russian standard time": "Europe/Moscow", "turkey standard time": "Europe/Istanbul", "israel standard time": "Asia/Jerusalem", "south africa standard time": "Africa/Johannesburg", "egypt standard time": "Africa/Cairo",
  "arabian standard time": "Asia/Dubai", "iran standard time": "Asia/Tehran", "pakistan standard time": "Asia/Karachi", "india standard time": "Asia/Kolkata", "nepal standard time": "Asia/Kathmandu",
  "bangladesh standard time": "Asia/Dhaka", "se asia standard time": "Asia/Bangkok", "china standard time": "Asia/Shanghai", "singapore standard time": "Asia/Singapore", "tokyo standard time": "Asia/Tokyo", "korea standard time": "Asia/Seoul",
  "aus eastern standard time": "Australia/Sydney", "e. australia standard time": "Australia/Brisbane", "cen. australia standard time": "Australia/Adelaide", "w. australia standard time": "Australia/Perth", "new zealand standard time": "Pacific/Auckland",
  "eastern standard time": "America/New_York", "central standard time": "America/Chicago", "mountain standard time": "America/Denver", "us mountain standard time": "America/Phoenix", "pacific standard time": "America/Los_Angeles",
  "alaskan standard time": "America/Anchorage", "hawaiian standard time": "Pacific/Honolulu", "atlantic standard time": "America/Halifax", "newfoundland standard time": "America/St_Johns", "e. south america standard time": "America/Sao_Paulo",
  "argentina standard time": "America/Argentina/Buenos_Aires", "sa pacific standard time": "America/Bogota", utc: "UTC",
};
export function zoneFromIcs(name: string | undefined): string | null {
  if (!name) return null;
  const clean = name.trim();
  const windows = clean.toLowerCase();
  const direct = knownZone(clean) ?? (Object.hasOwn(WINDOWS_ZONES, windows) ? WINDOWS_ZONES[windows] : null);
  if (direct) return direct;
  // "/example.org/20240101_1/Europe/Paris" and the like: the last two or three parts.
  const parts = clean.split("/").filter(Boolean);
  for (const count of [3, 2]) if (parts.length > count && knownZone(parts.slice(-count).join("/"))) return parts.slice(-count).join("/");
  return null;
}

type When = { day: string; at: Date | null; zone: string; unknownZone?: string };
function readWhen(entry: Property, defaultZone: string): When | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(entry.value.trim());
  if (!match) return null;
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  if (!isRealDay(day)) return null;
  if (!match[4]) return { day, at: null, zone: defaultZone };
  const [hours, minutes, seconds] = [Number(match[4]), Number(match[5]), Math.min(59, Number(match[6] ?? 0))];
  if (hours > 23 || minutes > 59) return null;
  const wall = dayToUtc(day) + ((hours * 60 + minutes) * 60 + seconds) * 1000;
  if (match[7]) return { day, at: new Date(wall), zone: "UTC" };
  const zone = zoneFromIcs(entry.params.TZID);
  return { day, at: instantOfWall(wall, zone ?? defaultZone), zone: zone ?? defaultZone, ...(entry.params.TZID && !zone ? { unknownZone: plainLine(entry.params.TZID, 60) } : {}) };
}

/** "PT1H30M", "P2D", "P1W" in milliseconds; null when it is not a sensible length. */
export function readDuration(text: string): number | null {
  const match = /^\+?P(?:(\d{1,3})W)?(?:(\d{1,4})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:(\d{1,6})S)?)?$/.exec(text.trim());
  if (!match || match.slice(1).every((part) => part === undefined)) return null;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  return weeks * 7 * DAY_MS + days * DAY_MS + hours * 60 * MINUTE_MS + minutes * MINUTE_MS + seconds * 1000;
}

const MAX_LENGTH_MS = 366 * DAY_MS;

function readEvent(props: Property[], defaultZone: string, warnings: Set<string>): { event: IcsEvent } | { skip: string; title: string } {
  const one = (name: string) => props.find((entry) => entry.name === name);
  const title = plainLine(unescapeText(one("SUMMARY")?.value ?? ""), 200) || "(no title)";
  const skip = (reason: string) => ({ skip: reason, title });
  if (one("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return skip("Marked as cancelled in the file.");
  const startEntry = one("DTSTART");
  const start = startEntry && readWhen(startEntry, defaultZone);
  if (!start) return skip("It has no start this app can read.");
  if (start.unknownZone) warnings.add(`The time zone “${start.unknownZone}” is not known here, so its times were read in ${defaultZone}. Check them.`);
  const allDay = start.at === null;
  const endEntry = one("DTEND");
  const end = endEntry ? readWhen(endEntry, defaultZone) : null;
  const length = one("DURATION") ? readDuration(one("DURATION")!.value) : null;

  let startsAt: Date;
  let endsAt: Date;
  let endDate: string | null = null;
  if (allDay) {
    endDate = end ? end.day : addDays(start.day, Math.max(1, Math.round((length ?? DAY_MS) / DAY_MS)));
    if (endDate <= start.day) endDate = addDays(start.day, 1);
    startsAt = startOfDay(start.day, defaultZone);
    endsAt = startOfDay(endDate, defaultZone);
  } else {
    startsAt = start.at!;
    endsAt = end?.at ?? new Date(startsAt.getTime() + (length ?? 0));
    if (endsAt < startsAt) return skip("It ends before it starts.");
  }
  if (endsAt.getTime() - startsAt.getTime() > MAX_LENGTH_MS) return skip("It lasts longer than a year.");

  let repeat: string | null = null;
  const rrules = props.filter((entry) => entry.name === "RRULE");
  if (rrules.length > 1) return skip("It has more than one repeat rule, which is not supported.");
  if (rrules[0]) {
    const parsed = parseRepeat(rrules[0].value);
    if (!parsed.ok) return skip(parsed.error);
    repeat = rrules[0].value.trim().toUpperCase();
  }
  if (one("RDATE")) warnings.add(`“${title}” has extra single dates, which were left out.`);

  const keyOf = (when: When) => (allDay ? when.day : when.at ? when.at.toISOString() : null);
  const exdates: string[] = [];
  for (const entry of props.filter((prop) => prop.name === "EXDATE")) {
    for (const value of entry.value.split(",")) {
      const when = exdates.length < ICS_LIMITS.exdates ? readWhen({ ...entry, value }, defaultZone) : null;
      const key = when && keyOf(when);
      if (key) exdates.push(key);
    }
  }
  const replaced = one("RECURRENCE-ID");
  const replacedWhen = replaced ? readWhen(replaced, defaultZone) : null;
  if (replaced && (replaced.params.RANGE || !replacedWhen)) return skip("It changes several dates of a series at once, which is not supported.");

  const attendees = new Map<string, IcsEvent["attendees"][number]>();
  for (const entry of props) {
    if ((entry.name !== "ATTENDEE" && entry.name !== "ORGANIZER") || attendees.size >= ICS_LIMITS.attendees) continue;
    const email = plainAddress(entry.value.replace(/^mailto:/i, ""));
    if (email) attendees.set(email, { email, name: plainLine(entry.params.CN ?? "", 120), organizer: entry.name === "ORGANIZER" || attendees.get(email)?.organizer === true });
  }
  return {
    event: {
      uid: plainLine(one("UID")?.value ?? "", 250), title, description: plainText(unescapeText(one("DESCRIPTION")?.value ?? ""), 10_000), location: plainLine(unescapeText(one("LOCATION")?.value ?? ""), 300),
      allDay, startsAt, endsAt, startDate: allDay ? start.day : null, endDate, timezone: start.zone, repeat, exdates: [...new Set(exdates)],
      occurrenceKey: replacedWhen ? (replacedWhen.at ? replacedWhen.at.toISOString() : replacedWhen.day) : null,
      busy: one("TRANSP")?.value.trim().toUpperCase() !== "TRANSPARENT", tentative: one("STATUS")?.value.trim().toUpperCase() === "TENTATIVE", attendees: [...attendees.values()],
    },
  };
}

/** Reads a whole file. `defaultZone` is used for times that name no zone. */
export function parseIcs(text: string, defaultZone: string): IcsResult {
  if (text.length > ICS_LIMITS.bytes) return { ok: false, error: "The file is too large. Files up to 2 MB can be read." };
  const clean = text.replace(/^\ufeff/, "");
  if (!/^\s*BEGIN:VCALENDAR/i.test(clean)) return { ok: false, error: "This is not a calendar file. It should start with BEGIN:VCALENDAR." };
  const lines = clean.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  if (lines.length > ICS_LIMITS.lines) return { ok: false, error: "The file has too many lines." };

  const events: IcsEvent[] = [];
  const skipped: IcsFile["skipped"] = [];
  const warnings = new Set<string>();
  const stack: string[] = [];
  let name = "";
  let props: Property[] = [];
  let found = 0;
  let repeating = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = property(line.length > 100_000 ? line.slice(0, 100_000) : line);
    if (!entry) continue;
    if (entry.name === "BEGIN") {
      stack.push(entry.value.trim().toUpperCase());
      if (stack.length > 10) return { ok: false, error: "The file is nested too deeply to be a calendar." };
      if (stack.at(-1) === "VEVENT") props = [];
      continue;
    }
    if (entry.name === "END") {
      const closed = stack.pop();
      if (closed !== entry.value.trim().toUpperCase()) return { ok: false, error: "The file is damaged: a section is closed that was not opened." };
      if (closed !== "VEVENT") continue;
      if (++found > ICS_LIMITS.events) return { ok: false, error: `The file has more than ${ICS_LIMITS.events} events. Split it into smaller files.` };
      const result = readEvent(props, defaultZone, warnings);
      if ("skip" in result) skipped.push({ title: result.title, reason: result.skip });
      else if (result.event.repeat && ++repeating > ICS_LIMITS.repeating) skipped.push({ title: result.event.title, reason: `Only ${ICS_LIMITS.repeating} repeating events are read from one file.` });
      else events.push(result.event);
      continue;
    }
    if (stack.at(-1) === "VEVENT" && props.length < 2000) props.push(entry);
    else if (stack.length === 1 && entry.name === "X-WR-CALNAME") name = plainLine(unescapeText(entry.value), 80);
  }
  if (stack.length > 0) return { ok: false, error: "The file is cut off: it ends in the middle." };
  return { ok: true, file: { name, events, skipped, warnings: [...warnings].slice(0, 20) } };
}

/** One line about an event in a preview. */
export const icsRepeatText = (event: IcsEvent): string | null => {
  const parsed = event.repeat ? parseRepeat(event.repeat) : null;
  return parsed?.ok ? describeRepeat(parsed.rule) : null;
};

// ---- writing ----

const pad = (value: number, size = 2) => String(value).padStart(size, "0");
const compactDay = (day: string) => day.replace(/-/g, "");
const compactInstant = (at: Date) => `${at.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
export const icsLocal = (at: Date, zone: string) => {
  const wall = wallParts(at, zone);
  return `${compactDay(wall.day)}T${wall.time.replace(":", "")}${pad(at.getUTCSeconds())}`;
};
export { compactDay, compactInstant };
