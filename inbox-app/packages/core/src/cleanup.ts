import { isListMail } from "./headers";
import type { Message } from "./types";

/**
 * Inbox cleanup: which conversations a set of criteria picks out. Pure, so the
 * preview, the check made again just before anything changes, and the tests
 * all use the same function.
 *
 * A cleanup never deletes: the only actions are archive, label and mark read.
 */

export type CleanupCondition =
  | { kind: "older_than"; amount: number; unit: "days" | "months" }
  /** An address ("news@shop.test") or a domain ("shop.test" or "@shop.test"; subdomains count). */
  | { kind: "from"; value: string }
  | { kind: "label"; label: string; has: boolean }
  | { kind: "read"; state: "unread" | "read" }
  /** Newsletters and other list mail, judged by the List-Id, List-Unsubscribe and Precedence headers. */
  | { kind: "bulk" }
  /** Sent by a machine: an Auto-Submitted header, or a no-reply style address. */
  | { kind: "automated" }
  /** No rule of this app ever changed the conversation. */
  | { kind: "untouched" };

export type CleanupCriteria = {
  /** Where to look: the inbox, or every conversation with received mail. */
  scope: "inbox" | "anywhere";
  /** "all": every condition must hold. "any": one is enough. The exclusions and the safety window always apply. */
  mode: "all" | "any";
  conditions: CleanupCondition[];
  excludeStarred: boolean;
  excludeReplied: boolean;
  /** Conversations with anything newer than this many days are never touched. At least SAFETY_MIN_DAYS. */
  safetyDays: number;
};

export type CleanupAction = { kind: "archive" } | { kind: "archive_label"; label: string } | { kind: "mark_read" };
export type CleanupSchedule = "off" | "weekly" | "monthly";

export const SAFETY_MIN_DAYS = 1;
export const SAFETY_DEFAULT_DAYS = 7;
export const SAFETY_MAX_DAYS = 365;
/** Most conversations one preview looks at, newest first. Older ones beyond this are not seen by that preview. */
export const CLEANUP_SCAN_CAP = 10_000;
/** Most conversations one run changes. A larger preview is cleaned oldest first; preview again for the rest. */
export const CLEANUP_RUN_CAP = 2_000;
/** Conversations changed per batch. A run can be paused or cancelled between batches. */
export const CLEANUP_BATCH_SIZE = 100;
export const SCHEDULE_CAP_DEFAULT = 500;
export const MAX_CONDITIONS = 8;

const DAY = 86_400_000;

/**
 * What is known about one conversation. From a full conversation every field
 * is set. From a list entry alone some are missing: a missing field means
 * "not known yet", and `evaluateCleanup` answers null when it would decide.
 */
export type ThreadFacts = {
  /** The newest message or draft. */
  lastActivityAt: Date;
  hasReceived?: boolean;
  inInbox?: boolean;
  /** Who sent the received messages, lower-cased, without repeats. */
  senders?: string[];
  /** When `senders` is not known: addresses the senders must be among. */
  possibleSenders?: string[];
  labels?: string[];
  unread?: boolean;
  starred?: boolean;
  replied?: boolean;
  /** Every received message is list mail. */
  bulk?: boolean;
  /** Every received message was sent by a machine. */
  automated?: boolean;
  /** A rule of this app changed it. */
  appActed?: boolean;
};

/** True when any is true; false when all are known false; otherwise unknown. */
function anyOf(values: (boolean | undefined)[]): boolean | undefined {
  if (values.some((value) => value === true)) return true;
  return values.every((value) => value === false) ? false : undefined;
}

const AUTOMATED_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|notifications?|alerts?|mailer-daemon|bounces?|automated|system|updates?)([+._-].*)?$/;

/** A message no person typed: marked Auto-Submitted, or from a no-reply style address. */
export function isAutomatedMail(message: Pick<Message, "from" | "headers">): boolean {
  const auto = message.headers?.autoSubmitted;
  if (auto && auto !== "no") return true;
  return AUTOMATED_LOCAL.test(message.from.email.toLowerCase().split("@")[0] ?? "");
}

/** Facts from a whole conversation (`getThread`). `appActed` comes from the app's own records. */
export function factsFromThread(messages: Message[], drafts: { updatedAt: Date }[] = [], extra: { appActed?: boolean } = {}): ThreadFacts {
  const received = messages.filter((message) => !message.isOutbound);
  const times = [...messages.map((message) => message.receivedAt.getTime()), ...drafts.map((draft) => draft.updatedAt.getTime())];
  return {
    lastActivityAt: new Date(times.length > 0 ? Math.max(...times) : 0),
    hasReceived: received.length > 0,
    // "Not archived" must be reported: a provider that says nothing leaves this unknown.
    inInbox: anyOf(received.map((message) => (message.isArchived === undefined ? undefined : !message.isArchived))),
    senders: [...new Set(received.map((message) => message.from.email.toLowerCase()))],
    labels: messages.some((message) => message.labels === undefined) ? undefined : [...new Set(messages.flatMap((message) => message.labels ?? []))],
    unread: anyOf(received.map((message) => (message.isRead === undefined ? undefined : !message.isRead))),
    starred: anyOf(messages.map((message) => message.isStarred)),
    replied: messages.some((message) => message.isOutbound),
    bulk: received.length > 0 && received.every((message) => isListMail(message)),
    automated: received.length > 0 && received.every((message) => isAutomatedMail(message)),
    appActed: extra.appActed,
  };
}

/** The little a list entry tells: enough to rule most conversations out without opening them. */
export function factsFromSummary(summary: { latestAt: Date; unread: boolean; starred: boolean; labels: string[]; participants: { email: string }[] }, ownerEmail: string): ThreadFacts {
  return {
    lastActivityAt: summary.latestAt,
    labels: summary.labels,
    starred: summary.starred,
    unread: summary.unread,
    possibleSenders: [...summary.participants.map((person) => person.email.toLowerCase()), ownerEmail.toLowerCase()],
  };
}

/** The moment that is `amount` days or calendar months before `now` (UTC). A month that is too short ends on its last day. */
export function cleanupCutoff(now: Date, amount: number, unit: "days" | "months"): Date {
  if (unit === "days") return new Date(now.getTime() - amount * DAY);
  const target = new Date(now);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() - amount);
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return target;
}

/** `value` is an address, or a domain with or without a leading "@". A domain also covers its subdomains. */
export function cleanupSenderMatches(value: string, email: string): boolean {
  const want = value.trim().toLowerCase();
  const address = email.trim().toLowerCase();
  if (!want) return false;
  if (want.includes("@") && !want.startsWith("@")) return address === want;
  const domain = want.replace(/^@/, "");
  const actual = address.slice(address.lastIndexOf("@") + 1);
  return actual === domain || actual.endsWith(`.${domain}`);
}

type Tri = boolean | null;
const known = (value: boolean | undefined): Tri => (value === undefined ? null : value);

function conditionHolds(condition: CleanupCondition, facts: ThreadFacts, now: Date): Tri {
  switch (condition.kind) {
    case "older_than":
      return facts.lastActivityAt.getTime() <= cleanupCutoff(now, condition.amount, condition.unit).getTime();
    case "from":
      if (facts.senders) return facts.senders.length > 0 && facts.senders.every((sender) => cleanupSenderMatches(condition.value, sender));
      if (facts.possibleSenders && !facts.possibleSenders.some((sender) => cleanupSenderMatches(condition.value, sender))) return false;
      return null;
    case "label": {
      if (!facts.labels) return null;
      const has = facts.labels.some((label) => label.toLowerCase() === condition.label.trim().toLowerCase());
      return has === condition.has;
    }
    case "read":
      return facts.unread === undefined ? null : facts.unread === (condition.state === "unread");
    case "bulk":
      return known(facts.bulk);
    case "automated":
      return known(facts.automated);
    case "untouched":
      return facts.appActed === undefined ? null : !facts.appActed;
  }
}

export type CleanupVerdict = { match: Tri; /** For a "no": why, in words that finish "This conversation …". */ why?: string };

/**
 * Does the conversation fall under the criteria at `now`? `true` and `false`
 * are final. `null` means the facts given are not enough: get the whole
 * conversation. With full facts, anything a provider did not report (starred,
 * archived) also gives null, and the caller must treat null as "leave it alone".
 */
export function evaluateCleanup(criteria: CleanupCriteria, facts: ThreadFacts, now: Date): CleanupVerdict {
  const safetyDays = Math.max(SAFETY_MIN_DAYS, Math.floor(Number(criteria.safetyDays)) || SAFETY_DEFAULT_DAYS);
  if (facts.hasReceived === false) return { match: false, why: "has no received mail" };
  if (facts.lastActivityAt.getTime() > now.getTime() - safetyDays * DAY) return { match: false, why: `has something from the last ${plural(safetyDays, "day")}` };
  if (criteria.scope === "inbox" && facts.inInbox === false) return { match: false, why: "is no longer in the inbox" };
  if (criteria.excludeStarred && facts.starred === true) return { match: false, why: "is starred" };
  if (criteria.excludeReplied && facts.replied === true) return { match: false, why: "has a reply from you" };
  if (criteria.conditions.length === 0) return { match: false, why: "matches no condition" };

  const results = criteria.conditions.map((condition) => conditionHolds(condition, facts, now));
  const conditions: Tri =
    criteria.mode === "all"
      ? results.includes(false) ? false : results.includes(null) ? null : true
      : results.includes(true) ? true : results.includes(null) ? null : false;
  if (conditions === false) return { match: false, why: criteria.mode === "all" ? "no longer meets every condition" : "no longer meets any condition" };

  // A guard that is known has already passed above; one that is unknown leaves the answer open.
  const open = facts.hasReceived === undefined || (criteria.scope === "inbox" && facts.inInbox === undefined) || (criteria.excludeStarred && facts.starred === undefined) || (criteria.excludeReplied && facts.replied === undefined);
  return { match: open || conditions === null ? null : true };
}

/** The final answer for a fully known conversation: anything short of a clear yes is a no. */
export const matchesCleanup = (criteria: CleanupCriteria, facts: ThreadFacts, now: Date): boolean => evaluateCleanup(criteria, facts, now).match === true;

// ---- checking input ---------------------------------------------------------

const isObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);
const wholeNumber = (value: unknown, min: number, max: number) => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const shortText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

function parseCondition(raw: unknown): CleanupCondition | string {
  if (!isObject(raw)) return "A condition is not valid.";
  switch (raw.kind) {
    case "older_than":
      if (raw.unit !== "days" && raw.unit !== "months") return "Choose days or months.";
      if (!wholeNumber(raw.amount, 1, raw.unit === "days" ? 3650 : 120)) return "“Older than” needs a whole number of at least 1.";
      return { kind: "older_than", amount: raw.amount, unit: raw.unit };
    case "from": {
      if (!shortText(raw.value, 254)) return "Enter a sender’s address or domain.";
      const value = raw.value.trim().toLowerCase();
      if (/\s/.test(value) || !/^@?[^@\s]+\.[^@\s]+$|^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return `“${value.slice(0, 60)}” is not an address or a domain.`;
      return { kind: "from", value };
    }
    case "label":
      if (!shortText(raw.label, 100)) return "Choose a label.";
      return { kind: "label", label: raw.label.trim(), has: raw.has !== false };
    case "read":
      return raw.state === "unread" || raw.state === "read" ? { kind: "read", state: raw.state } : "Choose read or unread.";
    case "bulk":
    case "automated":
    case "untouched":
      return { kind: raw.kind };
    default:
      return "A condition is not valid.";
  }
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Check criteria from outside (a form, a saved preset) and return a clean copy, or what is wrong in plain words. */
export function parseCleanupCriteria(raw: unknown): Parsed<CleanupCriteria> {
  if (!isObject(raw)) return { ok: false, error: "The criteria are missing." };
  if (!Array.isArray(raw.conditions) || raw.conditions.length === 0) return { ok: false, error: "Add at least one condition." };
  if (raw.conditions.length > MAX_CONDITIONS) return { ok: false, error: `At most ${MAX_CONDITIONS} conditions.` };
  const conditions: CleanupCondition[] = [];
  for (const entry of raw.conditions) {
    const condition = parseCondition(entry);
    if (typeof condition === "string") return { ok: false, error: condition };
    conditions.push(condition);
  }
  const safetyDays = raw.safetyDays ?? SAFETY_DEFAULT_DAYS;
  if (!wholeNumber(safetyDays, SAFETY_MIN_DAYS, SAFETY_MAX_DAYS)) return { ok: false, error: `The safety window must be between ${SAFETY_MIN_DAYS} and ${SAFETY_MAX_DAYS} days. It cannot be turned off.` };
  return {
    ok: true,
    value: {
      scope: raw.scope === "anywhere" ? "anywhere" : "inbox", mode: raw.mode === "any" ? "any" : "all", conditions,
      excludeStarred: raw.excludeStarred !== false, excludeReplied: raw.excludeReplied !== false, safetyDays,
    },
  };
}

export function parseCleanupAction(raw: unknown): Parsed<CleanupAction> {
  if (isObject(raw) && (raw.kind === "archive" || raw.kind === "mark_read")) return { ok: true, value: { kind: raw.kind } };
  if (isObject(raw) && raw.kind === "archive_label") return shortText(raw.label, 100) ? { ok: true, value: { kind: "archive_label", label: raw.label.trim() } } : { ok: false, error: "Enter the label to add." };
  return { ok: false, error: "Choose what to do: archive, archive and label, or mark as read." };
}

// ---- words ------------------------------------------------------------------

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

function describeCondition(condition: CleanupCondition): string {
  switch (condition.kind) {
    case "older_than": return `are older than ${plural(condition.amount, condition.unit === "days" ? "day" : "month")}`;
    case "from": return `come only from ${condition.value}`;
    case "label": return condition.has ? `have the label “${condition.label}”` : `do not have the label “${condition.label}”`;
    case "read": return condition.state === "unread" ? "have unread mail" : "are fully read";
    case "bulk": return "look like newsletters or other list mail";
    case "automated": return "were sent by a machine, not a person";
    case "untouched": return "were never changed by one of your rules";
  }
}

const joinWords = (parts: string[], word: string) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} ${word} ${parts[parts.length - 1]}`);

/** The criteria as one plain sentence. */
export function describeCleanupCriteria(criteria: CleanupCriteria): string {
  const where = criteria.scope === "inbox" ? "Conversations in your inbox" : "Conversations anywhere in your mailbox";
  const conditions = criteria.conditions.length === 0 ? "match (add a condition)" : joinWords(criteria.conditions.map(describeCondition), criteria.mode === "all" ? "and" : "or");
  const except = [...(criteria.excludeStarred ? ["starred ones"] : []), ...(criteria.excludeReplied ? ["ones you replied to"] : []), `anything with mail from the last ${plural(Math.max(SAFETY_MIN_DAYS, criteria.safetyDays), "day")}`];
  return `${where} that ${conditions}. Never ${joinWords(except, "or")}.`;
}

/** "Archive", "Archive and label “Old”", "Mark as read". */
export function describeCleanupAction(action: CleanupAction): string {
  return action.kind === "archive" ? "Archive" : action.kind === "mark_read" ? "Mark as read" : `Archive and label “${action.label}”`;
}

export const CLEANUP_AGE_BUCKETS = ["Under 1 month", "1 to 3 months", "3 to 6 months", "6 to 12 months", "1 to 2 years", "Over 2 years"] as const;
/** Index into CLEANUP_AGE_BUCKETS for a conversation last active at `at`. */
export function cleanupAgeBucket(at: Date, now: Date): number {
  const days = (now.getTime() - at.getTime()) / DAY;
  return days < 30 ? 0 : days < 91 ? 1 : days < 183 ? 2 : days < 365 ? 3 : days < 730 ? 4 : 5;
}

// ---- starting points --------------------------------------------------------

export type CleanupPresetTemplate = { id: string; name: string; description: string; criteria: CleanupCriteria; action: CleanupAction };
const base = { scope: "inbox", mode: "all", excludeStarred: true, excludeReplied: true, safetyDays: SAFETY_DEFAULT_DAYS } as const;

export const CLEANUP_STARTING_POINTS: CleanupPresetTemplate[] = [
  { id: "old-newsletters", name: "Old newsletters", description: "List mail you have had for three months or more.", criteria: { ...base, conditions: [{ kind: "bulk" }, { kind: "older_than", amount: 3, unit: "months" }] }, action: { kind: "archive" } },
  { id: "old-notifications", name: "Old notifications", description: "Automatic mail (alerts, receipts, no-reply senders) older than a month.", criteria: { ...base, conditions: [{ kind: "automated" }, { kind: "older_than", amount: 1, unit: "months" }] }, action: { kind: "archive" } },
  { id: "older-than-a-year", name: "Older than a year, not starred", description: "Every conversation with nothing new for a year, whoever sent it. Starred mail stays.", criteria: { ...base, excludeReplied: false, conditions: [{ kind: "older_than", amount: 12, unit: "months" }] }, action: { kind: "archive" } },
  { id: "long-unread", name: "Unread for six months", description: "Mail you never opened and probably never will. Marked as read, left where it is.", criteria: { ...base, conditions: [{ kind: "read", state: "unread" }, { kind: "older_than", amount: 6, unit: "months" }] }, action: { kind: "mark_read" } },
];

// ---- scheduled cleanups -----------------------------------------------------

const pad = (value: number) => String(value).padStart(2, "0");

/** The period a moment falls in: an ISO week ("2026-W07", weeks start on Monday) or a month ("2026-02"), in UTC. */
export function cleanupPeriod(schedule: "weekly" | "monthly", at: Date): string {
  if (schedule === "monthly") return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % 7)); // the Thursday of this week decides the year
  const firstThursday = new Date(Date.UTC(day.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((day.getTime() - firstThursday.getTime()) / DAY - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${day.getUTCFullYear()}-W${pad(week)}`;
}

/** Hour of the day (UTC) at which scheduled cleanups start. */
export const CLEANUP_RUN_HOUR_UTC = 6;

/** The first scheduled start after `after`: Monday (weekly) or the 1st (monthly), 06:00 UTC. */
export function nextCleanupRun(schedule: "weekly" | "monthly", after: Date): { period: string; runAt: Date } {
  let runAt: Date;
  if (schedule === "monthly") {
    runAt = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), 1, CLEANUP_RUN_HOUR_UTC));
    if (runAt.getTime() <= after.getTime()) runAt = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth() + 1, 1, CLEANUP_RUN_HOUR_UTC));
  } else {
    const sinceMonday = (after.getUTCDay() + 6) % 7;
    runAt = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate() - sinceMonday, CLEANUP_RUN_HOUR_UTC));
    if (runAt.getTime() <= after.getTime()) runAt = new Date(runAt.getTime() + 7 * DAY);
  }
  return { period: cleanupPeriod(schedule, runAt), runAt };
}

/** A scheduled run is held when it would touch more than this many times the last one, and at least GROWTH_MIN_EXTRA more. */
export const GROWTH_FACTOR = 3;
export const GROWTH_MIN_EXTRA = 100;

/**
 * Guard against a mistake in the criteria: compare what a scheduled run would
 * touch with what the last one found. `previous` is null when there is
 * nothing to compare with (the first run), which always passes.
 */
export function growthGuard(previous: number | null, current: number, limits: { factor?: number; minExtra?: number } = {}): { ok: true } | { ok: false; reason: string } {
  if (previous === null) return { ok: true };
  const factor = limits.factor ?? GROWTH_FACTOR;
  const minExtra = limits.minExtra ?? GROWTH_MIN_EXTRA;
  if (current > previous * factor && current - previous >= minExtra) {
    return { ok: false, reason: `This run would touch ${plural(current, "conversation")}; the last one found ${previous.toLocaleString("en-US")}. Nothing was changed.` };
  }
  return { ok: true };
}
