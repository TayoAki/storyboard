import { bucketed, isPublicMailDomain, MIN_REPLIES, MIN_REPLIES_ONE, REPLY_BUCKETS, spreadOf, weekStart, WORK_BUCKETS, workClock, type Spread, type WaitSide } from "@app/core";
import type { Queryable } from "./db";
import type { ReportRange, ReportState } from "./report-range";

/** Response times, given and received, and who is still waiting. */

export type Answer = { /** Seconds, by the clock or in working hours. */ took: number; day: string; person: string; domain: string };
export type AnswerFilter = { person?: string; domain?: string };

/**
 * Answers that were given in the range, whenever the wait began: a finished
 * week never changes afterwards. Your own answers can be measured in your
 * working hours. Other people's always run by the clock, because nobody told
 * the app when they work.
 */
export async function answersIn(db: Queryable, range: ReportRange, side: WaitSide, state: Pick<ReportState, "useWorkingHours" | "hours">, filter: AnswerFilter = {}, working = state.useWorkingHours): Promise<Answer[]> {
  const rows = await db.query<{ opened: number; replied: number; day: string; person: string; domain: string }>(
    `select extract(epoch from opened_at)::float8 as opened, extract(epoch from replied_at)::float8 as replied, to_char(replied_at at time zone $5, 'YYYY-MM-DD') as day, person, domain
     from mail_waits where mail_account_id = $1 and side = $4 and replied_at >= $2 and replied_at < $3 and ($6::text is null or person = $6) and ($7::text is null or domain = $7)`,
    [range.accountId, range.start, range.end, side, range.timezone, filter.person ?? null, filter.domain ?? null],
  );
  if (!(side === "you" && working) || rows.length === 0) return rows.map(({ opened, replied, ...row }) => ({ ...row, took: replied - opened }));
  const first = rows.reduce((least, row) => Math.min(least, row.opened), Infinity);
  const clock = workClock(state.hours, new Date(first * 1000), range.end);
  return rows.map(({ opened, replied, ...row }) => ({ ...row, took: clock(opened * 1000, replied * 1000) }));
}

export type ReplyReport = {
  working: boolean;
  spread: Spread;
  buckets: { label: string; value: number }[];
  /** By week (Monday first), each with its own spread; a week with few answers has none. */
  weeks: { week: string; spread: Spread }[];
  /** People with the most answers in the range. */
  people: { person: string; spread: Spread }[];
};

export function replyReport(answers: Answer[], range: ReportRange, working: boolean): ReplyReport {
  const took = answers.map((answer) => answer.took);
  const byWeek = groupBy(answers, (answer) => weekStart(answer.day));
  const people = [...groupBy(answers, (answer) => answer.person)].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).slice(0, 15);
  return {
    working, spread: spreadOf(took, MIN_REPLIES), buckets: bucketed(took, working ? WORK_BUCKETS : REPLY_BUCKETS),
    weeks: [...new Set(range.days.map(weekStart))].map((week) => ({ week, spread: spreadOf(byWeek.get(week)?.map((answer) => answer.took) ?? [], MIN_REPLIES_ONE) })),
    people: people.map(([person, list]) => ({ person, spread: spreadOf(list.map((answer) => answer.took), MIN_REPLIES_ONE) })),
  };
}

export function groupBy<T>(list: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of list) { const at = key(item); const group = out.get(at); if (group) group.push(item); else out.set(at, [item]); }
  return out;
}

export type Waiting = { threadId: string; person: string; name: string | null; since: Date; subject: string | null };
export type WaitingReport = { list: Waiting[]; total: number; /** Older than the limit, not listed. */ older: number };
export const WAITING_DAYS = 90;

const STILL_OPEN = `w.mail_account_id = $1 and w.side = $2 and w.replied_at is null and not w.lapsed and ($3::text is null or w.person = $3) and ($4::text is null or w.domain = $4)
    and not exists (select 1 from reply_threads r where r.mail_account_id = $1 and r.thread_id = w.thread_id and r.state = 'closed' and r.last_message_at >= w.opened_at)`;

/** When each wait of the last 90 days that is still open began, oldest first. */
export async function waitingSince(db: Queryable, accountId: string, side: WaitSide, now: Date, filter: AnswerFilter = {}): Promise<Date[]> {
  const rows = await db.query<{ at: Date }>(`select w.opened_at as at from mail_waits w where ${STILL_OPEN} and w.opened_at >= $5 order by 1`, [accountId, side, filter.person ?? null, filter.domain ?? null, new Date(now.getTime() - WAITING_DAYS * 86_400_000)]);
  return rows.map((row) => row.at);
}

/**
 * Conversations where it is still somebody's turn, longest first. Left out:
 * ones the user marked as done or not needing an answer on the Replies screen,
 * or that it judged finished, unless something was written since. `older` than
 * 90 days are only counted.
 */
export async function waitingReport(db: Queryable, accountId: string, side: WaitSide, now: Date, opts: AnswerFilter & { limit?: number } = {}): Promise<WaitingReport> {
  const where = STILL_OPEN;
  const cut = new Date(now.getTime() - WAITING_DAYS * 86_400_000);
  const params = [accountId, side, opts.person ?? null, opts.domain ?? null, cut];
  const [counts] = await db.query(`select count(*) filter (where w.opened_at >= $5)::int as total, count(*) filter (where w.opened_at < $5)::int as older from mail_waits w where ${where}`, params);
  const list = await db.query(
    `select w.thread_id as "threadId", w.person, w.opened_at as since, (select f.person_name from mail_facts f where f.mail_account_id = $1 and f.person = w.person and not f.outbound and f.person_name is not null order by f.at desc limit 1) as name,
       (select d.subject from decisions d where d.mail_account_id = $1 and d.message_id = w.opened_id) as subject
     from mail_waits w where ${where} and w.opened_at >= $5 order by w.opened_at, w.thread_id limit $6`,
    [...params, opts.limit ?? 50],
  );
  return { list: list as Waiting[], total: counts.total, older: counts.older };
}

/** How the waits that began in the range ended: answered, given up, or still open. */
export async function waitOutcomes(db: Queryable, range: ReportRange, side: WaitSide): Promise<{ opened: number; answered: number }> {
  const [row] = await db.query("select count(*)::int as opened, count(replied_at)::int as answered from mail_waits where mail_account_id = $1 and side = $4 and opened_at >= $2 and opened_at < $3", [range.accountId, range.start, range.end, side]);
  return row as { opened: number; answered: number };
}

export const isCompanyDomain = (domain: string) => domain !== "" && !isPublicMailDomain(domain);
