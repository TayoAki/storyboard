/**
 * The daily digest: pure helpers. Builds the digest text from rows the caller
 * loaded, and works out when the next digest is due. No model, no I/O, and the
 * same input always gives the same output.
 */

export const DIGEST_SECTIONS = ["handled", "waiting", "failed", "leads"] as const;
export type DigestSectionId = (typeof DIGEST_SECTIONS)[number];

export const DIGEST_SECTION_LABEL: Record<DigestSectionId, string> = {
  handled: "Handled for you",
  waiting: "Waiting for your approval",
  failed: "Did not work",
  leads: "Leads emailed",
};

/** What happened in a period, as loaded from the database. */
export type DigestData = {
  /** Incoming emails looked at in the period. */
  processed: number;
  /** Of those, how many matched no rule. */
  noMatch: number;
  handled: {
    ruleName: string;
    emails: number;
    actions: { type: string; count: number }[];
    examples: { from: string; subject: string }[];
  }[];
  /** Everything in the review queue right now, oldest first. */
  waiting: { from: string; subject: string; ruleName: string | null; action: string; to?: string | null }[];
  failed: { from: string; subject: string; ruleName: string | null; action: string; error: string | null }[];
  /** Jobs that ran out of retries in the period. */
  deadJobs: number;
  leads: { to: string; ruleName: string | null }[];
};

export type DigestOptions = {
  /** The local date the digest is for, YYYY-MM-DD. */
  day: string;
  periodStart: Date;
  periodEnd: Date;
  timezone: string;
  sections: readonly DigestSectionId[];
  /** Lines shown per section before "and N more". Default 10. */
  maxLines?: number;
};

export type DigestSection = { id: DigestSectionId; title: string; summary: string; lines: string[]; more: number };

export type Digest = {
  day: string;
  subject: string;
  text: string;
  sections: DigestSection[];
  totals: { processed: number; noMatch: number; handled: number; waiting: number; failed: number; leads: number };
  /** True when none of the chosen sections has anything to report. */
  empty: boolean;
};

const ACTION_PHRASE: Record<string, string> = {
  label: "labelled",
  archive: "archived",
  mark_read: "marked read",
  star: "starred",
  draft_reply: "reply drafted",
  reply: "replied",
  forward: "forwarded",
  send_lead_email: "lead emailed",
};

const ACTION_NAME: Record<string, string> = {
  label: "Label",
  archive: "Archive",
  mark_read: "Mark read",
  star: "Star",
  draft_reply: "Draft a reply",
  reply: "Send a reply",
  forward: "Forward",
  send_lead_email: "Email the lead",
};

/** Email text is untrusted: keep it on one line, without control characters, and short. */
export function oneLine(text: string, max = 80): string {
  const clean = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function cap(lines: string[], max: number): { lines: string[]; more: number } {
  return lines.length > max ? { lines: lines.slice(0, max), more: lines.length - max } : { lines, more: 0 };
}

export function buildDigest(data: DigestData, options: DigestOptions): Digest {
  const max = options.maxLines ?? 10;
  const wanted = DIGEST_SECTIONS.filter((id) => options.sections.includes(id));

  const handledRules = [...data.handled].filter((rule) => rule.emails > 0).sort((a, b) => b.emails - a.emails || a.ruleName.localeCompare(b.ruleName));
  const totals = {
    processed: data.processed,
    noMatch: data.noMatch,
    handled: handledRules.reduce((sum, rule) => sum + rule.emails, 0),
    waiting: data.waiting.length,
    failed: data.failed.length + data.deadJobs,
    leads: data.leads.length,
  };

  const build: Record<DigestSectionId, () => Omit<DigestSection, "id" | "title">> = {
    handled: () => {
      const lines = handledRules.map((rule) => {
        const actions = [...rule.actions]
          .filter((action) => action.count > 0)
          .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
          .map((action) => `${action.count} ${ACTION_PHRASE[action.type] ?? action.type}`)
          .join(", ");
        const example = rule.examples[0];
        return `${oneLine(rule.ruleName, 60)}: ${plural(rule.emails, "email")}${actions ? ` (${actions})` : ""}${example ? `, e.g. “${oneLine(example.subject, 60)}”` : ""}`;
      });
      const summary = totals.handled === 0 ? "Nothing was handled automatically." : `${plural(totals.handled, "email")} handled by ${plural(handledRules.length, "rule")}.`;
      return { summary, ...cap(lines, max) };
    },
    waiting: () => {
      const lines = data.waiting.map(
        (item) => `${ACTION_NAME[item.action] ?? item.action}${item.to ? ` (${oneLine(item.to, 80)})` : ""}: “${oneLine(item.subject, 60)}” from ${oneLine(item.from, 80)}${item.ruleName ? `, rule ${oneLine(item.ruleName, 60)}` : ""}`,
      );
      const summary = totals.waiting === 0 ? "Nothing is waiting for you." : `${plural(totals.waiting, "action")} waiting in the review queue.`;
      return { summary, ...cap(lines, max) };
    },
    failed: () => {
      const lines = data.failed.map(
        (item) => `${ACTION_NAME[item.action] ?? item.action} on “${oneLine(item.subject, 60)}” from ${oneLine(item.from, 80)}${item.error ? `: ${oneLine(item.error, 120)}` : ""}`,
      );
      if (data.deadJobs > 0) lines.push(`${plural(data.deadJobs, "email")} could not be processed after all retries. See Activity to retry.`);
      const summary = totals.failed === 0 ? "Nothing failed." : `${plural(totals.failed, "problem")} to look at.`;
      return { summary, ...cap(lines, max) };
    },
    leads: () => {
      const lines = data.leads.map((lead) => `${oneLine(lead.to, 80)}${lead.ruleName ? ` (rule ${oneLine(lead.ruleName, 60)})` : ""}`);
      const summary = totals.leads === 0 ? "No leads were emailed." : `${plural(totals.leads, "lead")} emailed.`;
      return { summary, ...cap(lines, max) };
    },
  };

  const sections: DigestSection[] = wanted.map((id) => ({ id, title: DIGEST_SECTION_LABEL[id], ...build[id]() }));
  const empty = sections.every((section) => section.lines.length === 0);

  const headline = wanted
    .map((id) => ({ id, count: totals[id] }))
    .filter((part) => part.count > 0)
    .map((part) => `${part.count} ${{ handled: "handled", waiting: "waiting", failed: "failed", leads: part.count === 1 ? "lead emailed" : "leads emailed" }[part.id]}`)
    .join(", ");
  const dayText = formatDay(options.day);
  const subject = `Your inbox digest for ${dayText}: ${headline || "nothing to report"}`;

  const out: string[] = [
    `Your inbox digest for ${dayText}`,
    `Covers ${formatInstant(options.periodStart, options.timezone)} to ${formatInstant(options.periodEnd, options.timezone)} (${options.timezone}).`,
    "",
    `${plural(data.processed, "email")} looked at${data.noMatch > 0 ? `; ${data.noMatch} matched no rule and ${data.noMatch === 1 ? "was" : "were"} left alone` : ""}.`,
  ];
  for (const section of sections) {
    out.push("", section.title.toUpperCase(), section.summary);
    for (const line of section.lines) out.push(`- ${line}`);
    if (section.more > 0) out.push(`- and ${section.more} more`);
  }
  out.push("", "This digest was sent to you by your own inbox rules. Nothing in it was written by AI.");

  return { day: options.day, subject, text: out.join("\n"), sections, totals, empty };
}

// ---- Dates and time zones ----

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const isValidDigestTime = (time: string) => TIME.test(time);

export function isValidTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** "2026-12-31" → "Thu 31 Dec 2026". */
export function formatDay(day: string): string {
  const match = DAY.exec(day);
  if (!match) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** The wall-clock reading of an instant in a time zone, as if it were UTC. */
function wallClockAsUtc(instant: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

const pad = (value: number) => String(value).padStart(2, "0");

/** The local date (YYYY-MM-DD) of an instant in a time zone. */
export function localDay(instant: Date, timezone: string): string {
  const wall = new Date(wallClockAsUtc(instant, timezone));
  return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
}

function formatInstant(instant: Date, timezone: string): string {
  const wall = new Date(wallClockAsUtc(instant, timezone));
  return `${WEEKDAYS[wall.getUTCDay()]} ${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]} ${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}`;
}

export function addDays(day: string, count: number): string {
  const match = DAY.exec(day);
  if (!match) throw new Error(`Not a date: ${day}`);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + count));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The instant at which a wall-clock time occurs on a local date in a time zone. */
export function zonedTimeToUtc(day: string, time: string, timezone: string): Date {
  const d = DAY.exec(day);
  const t = TIME.exec(time);
  if (!d || !t) throw new Error(`Not a date and time: ${day} ${time}`);
  const wanted = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  // Two passes settle the offset on days when the clocks change.
  let guess = wanted - (wallClockAsUtc(new Date(wanted), timezone) - wanted);
  guess = wanted - (wallClockAsUtc(new Date(guess), timezone) - guess);
  return new Date(guess);
}

/** The next time the digest is due: today at `time` if that is still ahead, otherwise tomorrow. */
export function nextDigestRun(now: Date, time: string, timezone: string): { day: string; runAt: Date } {
  const today = localDay(now, timezone);
  const runAt = zonedTimeToUtc(today, time, timezone);
  if (runAt.getTime() > now.getTime()) return { day: today, runAt };
  const tomorrow = addDays(today, 1);
  return { day: tomorrow, runAt: zonedTimeToUtc(tomorrow, time, timezone) };
}
