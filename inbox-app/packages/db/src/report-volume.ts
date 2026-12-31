import { daysIn, MIN_BUSY_DAYS, MIN_BUSY_EMAILS, weekdayOf, weekStart, type DaySpan } from "@app/core";
import type { Queryable } from "./db";
import type { ReportRange } from "./report-range";

/** How much mail, when, in which conversations, with which files. Every query takes a covered range and one account. */

const args = (range: ReportRange) => [range.accountId, range.start, range.end];
const IN_RANGE = "mail_account_id = $1 and at >= $2 and at < $3";

export type VolumeDay = { day: string; people: number; lists: number; automatic: number; received: number; sent: number };

export async function volumePerDay(db: Queryable, range: ReportRange): Promise<VolumeDay[]> {
  const rows = await db.query<VolumeDay>(
    `select to_char(at at time zone $4, 'YYYY-MM-DD') as day, count(*) filter (where not outbound and kind = 'person')::int as people, count(*) filter (where not outbound and kind = 'list')::int as lists,
       count(*) filter (where not outbound and kind = 'automatic')::int as automatic, count(*) filter (where not outbound)::int as received, count(*) filter (where outbound)::int as sent
     from mail_facts where ${IN_RANGE} and kind <> 'self' group by 1`,
    [...args(range), range.timezone],
  );
  const known = new Map(rows.map((row) => [row.day, row]));
  return range.days.map((day) => known.get(day) ?? { day, people: 0, lists: 0, automatic: 0, received: 0, sent: 0 });
}

export type VolumeBin = VolumeDay & { /** The first day in it. */ from: string; days: number };
/** Days as they are up to about a month, whole weeks (Monday to Sunday) beyond. The first and last week can be shorter: `days` says so. */
export function binVolume(days: VolumeDay[]): { by: "day" | "week"; bins: VolumeBin[] } {
  if (days.length <= 31) return { by: "day", bins: days.map((day) => ({ ...day, from: day.day, days: 1 })) };
  const weeks = new Map<string, VolumeBin>();
  for (const day of days) {
    const key = weekStart(day.day);
    const bin = weeks.get(key) ?? { day: key, from: day.day, days: 0, people: 0, lists: 0, automatic: 0, received: 0, sent: 0 };
    for (const field of ["people", "lists", "automatic", "received", "sent"] as const) bin[field] += day[field];
    bin.days++;
    weeks.set(key, bin);
  }
  return { by: "week", bins: [...weeks.values()] };
}

export type BusyTimes = {
  /** [weekday 0 = Monday][hour] emails on such a day, on average over the days covered. */
  received: number[][];
  sent: number[][];
  /** Per weekday, Monday first. */
  byDay: { weekday: number; days: number; received: number; sent: number; receivedPerDay: number; sentPerDay: number }[];
  byHour: { hour: number; received: number; sent: number }[];
  total: { received: number; sent: number };
  /** Named only when there is enough mail over enough days, and one is ahead of the rest. */
  busiestDay: number | null;
  busiestHour: number | null;
  enough: boolean;
};

/**
 * Mail by weekday and hour in the account's time zone. A month has five of
 * some weekdays and four of others, so days are compared per day, not by
 * total. Use a range of finished days. The hour that a clock change repeats
 * counts as one hour; the one it skips stays empty that day.
 */
export async function busyTimes(db: Queryable, range: ReportRange): Promise<BusyTimes> {
  const rows = await db.query<{ weekday: number; hour: number; outbound: boolean; n: number }>(
    `select extract(isodow from at at time zone $4)::int - 1 as weekday, extract(hour from at at time zone $4)::int as hour, outbound, count(*)::int as n
     from mail_facts where ${IN_RANGE} and kind <> 'self' group by 1, 2, 3`,
    [...args(range), range.timezone],
  );
  const occurs = Array.from({ length: 7 }, () => 0);
  for (const day of range.days) occurs[(weekdayOf(day) + 6) % 7]!++;
  const grid = (outbound: boolean) => Array.from({ length: 7 }, (_, weekday) => Array.from({ length: 24 }, (_, hour) =>
    (rows.find((row) => row.outbound === outbound && row.weekday === weekday && row.hour === hour)?.n ?? 0) / Math.max(1, occurs[weekday]!)));
  const sum = (outbound: boolean, pick: (row: { weekday: number; hour: number }) => boolean) => rows.reduce((total, row) => total + (row.outbound === outbound && pick(row) ? row.n : 0), 0);
  const byDay = occurs.map((days, weekday) => {
    const received = sum(false, (row) => row.weekday === weekday);
    const sent = sum(true, (row) => row.weekday === weekday);
    return { weekday, days, received, sent, receivedPerDay: received / Math.max(1, days), sentPerDay: sent / Math.max(1, days) };
  });
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, received: sum(false, (row) => row.hour === hour), sent: sum(true, (row) => row.hour === hour) }));
  const total = { received: sum(false, () => true), sent: sum(true, () => true) };
  const enough = total.received >= MIN_BUSY_EMAILS && range.days.length >= MIN_BUSY_DAYS;
  return {
    received: grid(false), sent: grid(true), byDay, byHour, total, enough,
    busiestDay: enough ? onlyLargest(byDay.map((day) => day.receivedPerDay)) : null, busiestHour: enough ? onlyLargest(byHour.map((hour) => hour.received)) : null,
  };
}

/** The index of the largest value, or null when two share it. */
function onlyLargest(values: number[]): number | null {
  const top = Math.max(...values);
  const at = values.indexOf(top);
  return top > 0 && values.lastIndexOf(top) === at ? at : null;
}

export const LENGTH_BUCKETS = [["1 email", 1, 1], ["2 emails", 2, 2], ["3 to 5", 3, 5], ["6 to 10", 6, 10], ["11 to 20", 11, 20], ["Over 20", 21, 1e9]] as const;
export type LongConversation = { threadId: string; messages: number; people: number; first: Date; last: Date; person: string; name: string | null };
export type ConversationReport = { total: number; oneWay: number; buckets: { label: string; value: number }[]; median: number | null; longest: LongConversation[] };

/**
 * Conversations between people that had mail in the range, by how many emails
 * they hold in all (also those from before the range). Mailings and automatic
 * mail do not count, neither as conversations nor towards the length.
 */
export async function conversationReport(db: Queryable, range: ReportRange): Promise<ConversationReport> {
  const cte = `with active as (select distinct thread_id from mail_facts where ${IN_RANGE} and kind = 'person'),
    sized as (select f.thread_id, count(*)::int as n, bool_or(f.outbound) and bool_or(not f.outbound) as both_ways from mail_facts f join active using (thread_id) where f.mail_account_id = $1 and f.kind = 'person' group by 1)`;
  const [row] = await db.query(
    `${cte} select count(*)::int as total, count(*) filter (where not both_ways)::int as one_way, percentile_cont(0.5) within group (order by n) as median,
       ${LENGTH_BUCKETS.map(([, low, high], index) => `count(*) filter (where n between ${low} and ${high})::int as b${index}`).join(", ")} from sized`,
    args(range),
  );
  const longest = await db.query(
    `${cte}, top as (select thread_id, n from sized order by n desc, thread_id limit 20)
     select t.thread_id as "threadId", t.n as messages, min(f.at) as first, max(f.at) as last, (select count(*)::int from (
         select person from mail_facts p where p.mail_account_id = $1 and p.thread_id = t.thread_id and p.kind = 'person' and person <> '' union
         select unnest(recipients) from mail_facts p where p.mail_account_id = $1 and p.thread_id = t.thread_id and p.kind = 'person') q) as people,
       coalesce((array_agg(f.person order by f.at) filter (where f.person <> ''))[1], (array_agg(f.recipients[1] order by f.at) filter (where f.recipients[1] is not null))[1], '') as person,
       (array_agg(f.person_name order by f.at) filter (where f.person_name is not null))[1] as name
     from top t join mail_facts f on f.mail_account_id = $1 and f.thread_id = t.thread_id and f.kind = 'person' group by t.thread_id, t.n order by t.n desc, t.thread_id`,
    args(range),
  );
  return { total: row.total, oneWay: row.one_way, median: row.total > 0 ? Number(row.median) : null, buckets: LENGTH_BUCKETS.map(([label], index) => ({ label, value: row[`b${index}`] })), longest: longest as LongConversation[] };
}

export type AttachmentReport = {
  /** Emails that have files, the files, and their size. */
  received: { emails: number; files: number; bytes: number };
  sent: { emails: number; files: number; bytes: number };
  /** Emails for which the mail service did not say whether they have files. */
  unknown: number;
  kinds: { kind: string; files: number; bytes: number }[];
  senders: { email: string; name: string | null; files: number; bytes: number }[];
};

export async function attachmentReport(db: Queryable, range: ReportRange): Promise<AttachmentReport> {
  const rows = await db.query(
    `select outbound, count(*) filter (where files > 0)::int as emails, coalesce(sum(files), 0)::int as files, coalesce(sum(file_bytes), 0)::float8 as bytes, count(*) filter (where files is null)::int as unknown
     from mail_facts where ${IN_RANGE} and kind <> 'self' group by 1`, args(range));
  const kinds = await db.query(
    `select f.kind, count(*)::int as files, sum(f.size)::float8 as bytes from mail_facts m, unnest(m.file_kinds, m.file_sizes) as f(kind, size)
     where ${IN_RANGE.replace("mail_account_id", "m.mail_account_id")} and m.kind <> 'self' and m.files > 0 group by 1 order by 2 desc, 1`, args(range));
  const senders = await db.query(
    `select person as email, (array_agg(person_name order by at desc) filter (where person_name is not null))[1] as name, sum(files)::int as files, sum(file_bytes)::float8 as bytes
     from mail_facts where ${IN_RANGE} and not outbound and kind <> 'self' and files > 0 group by 1 order by bytes desc, files desc, 1 limit 15`, args(range));
  const side = (outbound: boolean) => { const row = rows.find((item) => item.outbound === outbound); return { emails: row?.emails ?? 0, files: row?.files ?? 0, bytes: row?.bytes ?? 0 }; };
  return { received: side(false), sent: side(true), unknown: rows.reduce((sum, row) => sum + row.unknown, 0), kinds: kinds as AttachmentReport["kinds"], senders: senders as AttachmentReport["senders"] };
}

export type Subscription = { email: string; name: string | null; emails: number; last: Date; first: Date; isNew: boolean; weekly: number[]; stopped: boolean };
export type SubscriptionReport = { senders: number; emails: number; received: number; weeks: string[]; list: Subscription[] };

/** Newsletters and mailing lists by sender, busiest first. "New" is said only when the 30 days before the range have been read as well. */
export async function subscriptionReport(db: Queryable, range: ReportRange, knownSince: Date | null, limit = 100): Promise<SubscriptionReport> {
  const weeks = [...new Set(range.days.map(weekStart))];
  const [totals] = await db.query(`select count(*)::int as received, count(*) filter (where kind = 'list')::int as emails, count(distinct person) filter (where kind = 'list')::int as senders from mail_facts where ${IN_RANGE} and not outbound and kind <> 'self'`, args(range));
  const rows = await db.query(
    `with per_week as (
       select person, date_trunc('week', at at time zone $4)::date as week, count(*)::int as n, max(at) as last, (array_agg(person_name order by at desc) filter (where person_name is not null))[1] as name
       from mail_facts where ${IN_RANGE} and not outbound and kind = 'list' group by 1, 2),
     top as (select person, sum(n)::int as emails, max(last) as last, (array_agg(name order by week desc) filter (where name is not null))[1] as name, jsonb_object_agg(to_char(week, 'YYYY-MM-DD'), n) as weekly
       from per_week group by 1 order by 2 desc, 1 limit $5)
     select top.*, (select min(at) from mail_facts f where f.mail_account_id = $1 and f.person = top.person and not f.outbound) as first,
       coalesce((select s.blocked or s.status = 'unsubscribed' from senders s where s.mail_account_id = $1 and s.email = top.person), false) as stopped
     from top order by emails desc, person`,
    [...args(range), range.timezone, limit],
  );
  const canTell = knownSince !== null && knownSince.getTime() <= range.start.getTime() - 30 * 86_400_000;
  return {
    ...(totals as { received: number; emails: number; senders: number }), weeks,
    list: rows.map((row) => ({ email: row.person, name: row.name, emails: row.emails, last: row.last, first: row.first, isNew: canTell && row.first >= range.start, weekly: weeks.map((week) => row.weekly[week] ?? 0), stopped: row.stopped })),
  };
}

export type InboxDay = { day: string; conversations: number; unread: number; capped: boolean; sample: boolean };
/** Measured days within a span. A day that was not measured is not in the list. */
export async function inboxDays(db: Queryable, accountId: string, span: DaySpan): Promise<InboxDay[]> {
  return db.query<InboxDay>("select to_char(day, 'YYYY-MM-DD') as day, conversations, unread, capped, sample from mail_inbox_days where mail_account_id = $1 and day between $2 and $3 order by day", [accountId, span.from, span.to]);
}
/** One entry per day of the span, null where the inbox was not measured, so that a line shows the gap. */
export const withGaps = (span: DaySpan, days: InboxDay[]): { day: string; value: InboxDay | null }[] => {
  const known = new Map(days.map((day) => [day.day, day]));
  return daysIn(span).map((day) => ({ day, value: known.get(day) ?? null }));
};
