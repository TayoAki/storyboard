import { addDays, daysIn, dayStart, DEFAULT_WORKING_HOURS, localDay, periodDays, type DaySpan, type ReportPeriod, type WorkingHours, workingHoursProblem } from "@app/core";
import type { Queryable } from "./db";
import { getAccountSettings } from "./settings";

/** What the reports cover: which days have really been read, and the part of a period that can be reported on. */

export type ReportState = {
  startedAt: Date;
  completeSince: Date | null;
  completeAll: boolean;
  caughtUpAt: Date;
  useWorkingHours: boolean;
  hours: WorkingHours;
  timezone: string;
  /** Conversations that could not be opened. */
  gaps: number;
  /** The oldest message known. */
  oldest: Date | null;
};

/** The account's reports, or null while they are off. */
export async function getReportState(db: Queryable, accountId: string): Promise<ReportState | null> {
  const [row] = await db.query(
    `select s.*, (select count(*)::int from report_gaps g where g.mail_account_id = s.mail_account_id) as gaps, (select min(at) from mail_facts f where f.mail_account_id = s.mail_account_id) as oldest
     from report_state s where mail_account_id = $1`, [accountId]);
  if (!row) return null;
  const { timezone } = await getAccountSettings(db, accountId);
  return {
    startedAt: row.started_at, completeSince: row.complete_since, completeAll: row.complete_all, caughtUpAt: row.caught_up_at, useWorkingHours: row.use_working_hours,
    hours: { timezone, days: row.work_days, start: row.work_start, end: row.work_end }, timezone, gaps: row.gaps, oldest: row.oldest,
  };
}

export type ReportHours = { useWorkingHours: boolean; days: number[]; start: string; end: string };
export const DEFAULT_REPORT_HOURS: ReportHours = { useWorkingHours: false, ...DEFAULT_WORKING_HOURS };

export async function saveReportHours(db: Queryable, accountId: string, next: ReportHours): Promise<{ ok: true } | { ok: false; error: string }> {
  const { timezone } = await getAccountSettings(db, accountId);
  const days = [...new Set(next.days)].sort();
  const problem = workingHoursProblem({ timezone, days, start: next.start, end: next.end });
  if (problem) return { ok: false, error: problem };
  const rows = await db.query("update report_state set use_working_hours = $2, work_days = $3, work_start = $4, work_end = $5, updated_at = now() where mail_account_id = $1 returning 1", [accountId, next.useWorkingHours, days, next.start, next.end]);
  return rows.length > 0 ? { ok: true } : { ok: false, error: "Turn reports on first." };
}

/** The check runs every four hours. Later than this and mail may be missing at the end. */
const STALE_MS = 9 * 3600_000;

export type ReportRange = {
  accountId: string;
  timezone: string;
  /** What was asked for. */
  asked: DaySpan;
  /** What can be reported on: whole days, all of whose mail has been read. Null when there are none. */
  covered: DaySpan | null;
  /** The covered days, oldest first. */
  days: string[];
  start: Date;
  end: Date;
  /** Days asked for that are missing because their mail has not been read. Days in the future do not count. */
  missingDays: number;
  /** True when the regular check is overdue, so the newest mail may be missing. */
  stale: boolean;
};

/**
 * Cut a span to the days whose mail has been read. The day on which reading
 * back has got to so far is left out, because only part of it is known. Days
 * before the mailbox's very first email are left out too: they would only
 * water down every "per day".
 * `finishedDaysOnly` leaves out today.
 */
export function coverSpan(accountId: string, state: Pick<ReportState, "completeSince" | "completeAll" | "caughtUpAt" | "timezone" | "oldest">, asked: DaySpan, now: Date, opts: { finishedDaysOnly?: boolean } = {}): ReportRange {
  const { timezone } = state;
  const today = localDay(now, timezone);
  const stale = now.getTime() - state.caughtUpAt.getTime() > STALE_MS;
  const lastKnown = stale ? localDay(state.caughtUpAt, timezone) : today;
  let to = asked.to < lastKnown ? asked.to : lastKnown;
  // With the check overdue, the day of the last check is only partly known, like today.
  if (opts.finishedDaysOnly && to === lastKnown) to = addDays(to, -1);
  let from = asked.from;
  let begins = asked.from; // where there is anything to know at all
  if (state.completeAll) {
    const first = state.oldest ? localDay(state.oldest, timezone) : addDays(to, 1);
    if (first > from) from = begins = first;
  } else {
    const known = state.completeSince ? addDays(localDay(state.completeSince, timezone), 1) : null;
    if (!known) from = addDays(to, 1);
    else if (known > from) from = known;
  }
  const covered = from <= to ? { from, to } : null;
  const reachable = asked.to < today ? asked.to : today;
  const wanted = begins <= reachable ? daysIn({ from: begins, to: reachable }).length : 0;
  const days = covered ? daysIn(covered) : [];
  const start = dayStart(from, timezone);
  const close = covered ? dayStart(addDays(to, 1), timezone) : start;
  const limit = stale ? state.caughtUpAt : now;
  const end = close < limit ? close : limit;
  return { accountId, timezone, asked, covered, days, start, end: end > start ? end : start, missingDays: Math.max(0, wanted - days.length - (opts.finishedDaysOnly && asked.to >= today ? 1 : 0)), stale };
}

export const periodRange = (accountId: string, state: ReportState, period: ReportPeriod, now = new Date(), opts: { finishedDaysOnly?: boolean } = {}) =>
  coverSpan(accountId, state, periodDays(period, state.timezone, now), now, opts);

/** How many messages of each sort are behind a set of figures. */
export type RangeCount = { received: number; sent: number; people: number; lists: number; automatic: number; conversations: number };
export async function countRange(db: Queryable, range: ReportRange): Promise<RangeCount> {
  const [row] = await db.query(
    `select count(*) filter (where not outbound)::int as received, count(*) filter (where outbound)::int as sent,
       count(*) filter (where not outbound and kind = 'person')::int as people, count(*) filter (where not outbound and kind = 'list')::int as lists,
       count(*) filter (where not outbound and kind = 'automatic')::int as automatic, count(distinct thread_id)::int as conversations
     from mail_facts where mail_account_id = $1 and at >= $2 and at < $3 and kind <> 'self'`,
    [range.accountId, range.start, range.end],
  );
  return row as RangeCount;
}

export type FactsTotal = { messages: number; conversations: number; self: number; oldest: Date | null; newest: Date | null };
export async function factsTotal(db: Queryable, accountId: string): Promise<FactsTotal> {
  const [row] = await db.query(
    "select count(*)::int as messages, count(distinct thread_id)::int as conversations, count(*) filter (where kind = 'self')::int as self, min(at) as oldest, max(at) as newest from mail_facts where mail_account_id = $1", [accountId]);
  return row as FactsTotal;
}
