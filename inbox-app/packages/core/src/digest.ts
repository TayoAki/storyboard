/**
 * Digests: pure helpers. Builds the digest text from rows the caller
 * loaded, and works out when the next digest is due. No model, no I/O, and the
 * same input always gives the same output.
 */

export const DIGEST_SECTIONS = ["items", "handled", "waiting", "failed", "leads"] as const;
export type DigestSectionId = (typeof DIGEST_SECTIONS)[number];

export const DIGEST_SECTION_LABEL: Record<DigestSectionId, string> = {
  items: "Saved for this digest",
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
  /** Emails that rules sent to this digest instead of the inbox, oldest first. */
  items?: { ruleName: string; from: string; subject: string }[];
  /** Different emails in `handled`. An email two rules handled is in both their counts but only once here. */
  handledEmails?: number;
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
  /** The digest's name, which starts the subject line. */
  title?: string;
  /** The local date the digest is for, YYYY-MM-DD. */
  day: string;
  periodStart: Date;
  periodEnd: Date;
  timezone: string;
  sections: readonly DigestSectionId[];
  /** Lines shown per section before "and N more". Default 10. */
  maxLines?: number;
  /** Emails listed per rule in "items". Higher, because these are not in the inbox. Default 50. */
  maxItems?: number;
};

export type DigestSection = { id: DigestSectionId; title: string; summary: string; lines: string[]; more: number; /** Lines under a heading each (the items, by rule). */ groups?: { title: string; lines: string[]; more: number }[] };

export type Digest = {
  day: string;
  subject: string;
  text: string;
  sections: DigestSection[];
  totals: { processed: number; noMatch: number; items: number; handled: number; waiting: number; failed: number; leads: number };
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
  move_folder: "moved to a folder",
  mark_spam: "marked as spam",
  add_to_digest: "added to a digest",
  set_category: "sender filed",
  notify: "notified",
  call_tool: "sent to a tool",
  create_task: "made into a task",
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
  move_folder: "Move to a folder",
  mark_spam: "Mark as spam",
  add_to_digest: "Add to digest",
  set_category: "Set the sender's category",
  notify: "Notify me",
  call_tool: "Use a connected tool",
  create_task: "Make a task",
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
  const items = data.items ?? [];
  const totals = {
    processed: data.processed,
    noMatch: data.noMatch,
    items: items.length,
    handled: data.handledEmails ?? handledRules.reduce((sum, rule) => sum + rule.emails, 0),
    waiting: data.waiting.length,
    failed: data.failed.length + data.deadJobs,
    leads: data.leads.length,
  };

  const build: Record<DigestSectionId, () => Omit<DigestSection, "id" | "title">> = {
    items: () => {
      const byRule = new Map<string, string[]>();
      for (const item of items) byRule.set(item.ruleName, [...(byRule.get(item.ruleName) ?? []), `“${oneLine(item.subject || "(no subject)", 100)}” from ${oneLine(item.from, 80)}`]);
      const groups = [...byRule]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .map(([ruleName, lines]) => ({ title: `${oneLine(ruleName, 60)} (${lines.length})`, ...cap(lines, options.maxItems ?? 50) }));
      const summary = items.length === 0 ? "No emails were saved for this digest." : `${plural(items.length, "email")} your rules sent here instead of the inbox.`;
      return { summary, lines: [], more: 0, groups };
    },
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
  const empty = sections.every((section) => section.lines.length === 0 && !section.groups?.length);

  const headline = wanted
    .map((id) => ({ id, count: totals[id] }))
    .filter((part) => part.count > 0)
    .map((part) => `${part.count} ${{ items: "to read", handled: "handled", waiting: "waiting", failed: "failed", leads: part.count === 1 ? "lead emailed" : "leads emailed" }[part.id]}`)
    .join(", ");
  const dayText = formatDay(options.day);
  const title = oneLine(options.title ?? "Your inbox digest", 60);
  const subject = `${title} for ${dayText}: ${headline || "nothing to report"}`;

  const out: string[] = [
    `${title} for ${dayText}`,
    `Covers ${formatInstant(options.periodStart, options.timezone)} to ${formatInstant(options.periodEnd, options.timezone)} (${options.timezone}).`,
    "",
    `${plural(data.processed, "email")} looked at${data.noMatch > 0 ? `; ${data.noMatch} matched no rule and ${data.noMatch === 1 ? "was" : "were"} left alone` : ""}.`,
  ];
  for (const section of sections) {
    out.push("", section.title.toUpperCase(), section.summary);
    for (const line of section.lines) out.push(`- ${line}`);
    if (section.more > 0) out.push(`- and ${section.more} more`);
    for (const group of section.groups ?? []) {
      out.push("", group.title);
      for (const line of group.lines) out.push(`- ${line}`);
      if (group.more > 0) out.push(`- and ${group.more} more, listed in the app under Digest`);
    }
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

/** 0 is Sunday, as in a digest's `weekdays`. */
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const EVERY_DAY: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

/** "Every day", "Monday to Friday", "Mon and Thu". */
export function describeWeekdays(weekdays: readonly number[]): string {
  const days = [1, 2, 3, 4, 5, 6, 0].filter((day) => weekdays.includes(day));
  if (days.length === 7) return "Every day";
  if (days.join() === "1,2,3,4,5") return "Monday to Friday";
  if (days.length === 1) return `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][days[0]!]}`;
  const names = days.map((day) => WEEKDAYS[day]!);
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The first allowed weekday on or after a day. */
export function nextAllowedDay(day: string, weekdays: readonly number[] = EVERY_DAY): string {
  for (let ahead = 0; ahead < 7; ahead++) if (weekdays.includes(weekdayOf(addDays(day, ahead)))) return addDays(day, ahead);
  throw new Error("Choose at least one day of the week");
}

/** How many days lie between a day's digest and the one before it: 1 for a daily digest, 7 for a weekly one. */
export function digestGapDays(day: string, weekdays: readonly number[]): number {
  for (let back = 1; back < 7; back++) if (weekdays.includes(weekdayOf(addDays(day, -back)))) return back;
  return 7;
}

/** The next time the digest is due: today at `time` if today is one of its days and that is still ahead, otherwise its next day. */
export function nextDigestRun(now: Date, time: string, timezone: string, weekdays: readonly number[] = EVERY_DAY): { day: string; runAt: Date } {
  const today = localDay(now, timezone);
  const first = zonedTimeToUtc(today, time, timezone).getTime() > now.getTime() ? today : addDays(today, 1);
  const day = nextAllowedDay(first, weekdays);
  return { day, runAt: zonedTimeToUtc(day, time, timezone) };
}
