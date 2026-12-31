import { MIN_REPLIES_ONE, spreadOf, weekStart, type FactKind, type Spread } from "@app/core";
import type { Queryable } from "./db";
import type { ReportRange, ReportState } from "./report-range";
import { answersIn, groupBy, isCompanyDomain } from "./report-replies";

/**
 * Who the mail is with. People only: mailings and automatic mail are left out
 * (they have a report of their own). An email you send to three people counts
 * once for each of them here, and once in the volume.
 */

const args = (range: ReportRange) => [range.accountId, range.start, range.end];
const IN_RANGE = "mail_account_id = $1 and at >= $2 and at < $3";
const NAME = "(array_agg(person_name order by at desc) filter (where person_name is not null))[1]";

export type PersonRow = { email: string; name: string | null; received: number; sent: number; last: Date; yours: Spread; theirs: Spread };
export type CompanyRow = Omit<PersonRow, "email" | "name"> & { domain: string; people: number };
export type Ranking<Row> = { rows: Row[]; total: number };

async function spreads(db: Queryable, range: ReportRange, state: ReportState, key: "person" | "domain") {
  const [yours, theirs] = await Promise.all([answersIn(db, range, "you", state), answersIn(db, range, "them", state)]);
  const of = (list: typeof yours) => { const groups = groupBy(list, (answer) => answer[key]); return (value: string) => spreadOf(groups.get(value)?.map((answer) => answer.took) ?? [], MIN_REPLIES_ONE); };
  return { yours: of(yours), theirs: of(theirs) };
}

/** People by emails exchanged. */
export async function peopleReport(db: Queryable, range: ReportRange, state: ReportState, limit = 50): Promise<Ranking<PersonRow>> {
  const rows = await db.query(
    `with traffic as (
       select person as email, count(*)::int as received, 0 as sent, max(at) as last from mail_facts where ${IN_RANGE} and not outbound and kind = 'person' group by 1
       union all select r.email, 0, count(*)::int, max(at) from mail_facts, unnest(recipients) as r(email) where ${IN_RANGE} and outbound and kind = 'person' group by 1),
     totals as (select email, sum(received)::int as received, sum(sent)::int as sent, max(last) as last from traffic group by 1),
     top as (select *, count(*) over ()::int as total from totals order by received + sent desc, email limit $4)
     select top.*, (select f.person_name from mail_facts f where f.mail_account_id = $1 and f.person = top.email and not f.outbound and f.person_name is not null order by f.at desc limit 1) as name
     from top order by received + sent desc, email`,
    [...args(range), limit],
  );
  const { yours, theirs } = await spreads(db, range, state, "person");
  return { total: rows[0]?.total ?? 0, rows: rows.map((row) => ({ email: row.email, name: row.name, received: row.received, sent: row.sent, last: row.last, yours: yours(row.email), theirs: theirs(row.email) })) };
}

/** Companies by emails exchanged: the part of the address after the @, never a public mail service. An email to three people at one company counts once for it. */
export async function companiesReport(db: Queryable, range: ReportRange, state: ReportState, limit = 50): Promise<Ranking<CompanyRow>> {
  const rows = await db.query(
    `with traffic as (
       select domain, person as email, message_id, at, false as outbound from mail_facts where ${IN_RANGE} and not outbound and kind = 'person'
       union all select split_part(r.email, '@', 2), r.email, message_id, at, true from mail_facts, unnest(recipients) as r(email) where ${IN_RANGE} and outbound and kind = 'person')
     select domain, count(distinct message_id) filter (where not outbound)::int as received, count(distinct message_id) filter (where outbound)::int as sent, count(distinct email)::int as people, max(at) as last
     from traffic group by 1 order by count(distinct message_id) desc, domain`,
    args(range),
  );
  const companies = rows.filter((row) => isCompanyDomain(row.domain));
  const { yours, theirs } = await spreads(db, range, state, "domain");
  return { total: companies.length, rows: companies.slice(0, limit).map((row) => ({ domain: row.domain, received: row.received, sent: row.sent, people: row.people, last: row.last, yours: yours(row.domain), theirs: theirs(row.domain) })) };
}

export type ContactReport = {
  /** What was asked for: one address, or a company's domain. */
  by: "person" | "domain";
  value: string;
  name: string | null;
  /** Over everything read, not only the range. */
  first: Date; last: Date;
  /** What sort of mail this sender sends, when it is not a person. */
  kind: FactKind | null;
  received: number; sent: number; conversations: number; files: number;
  weeks: { week: string; received: number; sent: number }[];
  people: { email: string; name: string | null; received: number; sent: number }[];
  yours: Spread; theirs: Spread;
};

/** One person, or one company. Null when no mail with them is known in this account. */
export async function contactReport(db: Queryable, range: ReportRange, state: ReportState, by: "person" | "domain", value: string): Promise<ContactReport | null> {
  const key = value.trim().toLowerCase();
  if (!key || (by === "domain" && !isCompanyDomain(key))) return null;
  const from = by === "person" ? "person = $2" : "domain = $2";
  const to = by === "person" ? "recipients @> array[$2]" : "exists (select 1 from unnest(recipients) r where split_part(r, '@', 2) = $2)";
  // Two halves, so that each can use its own index.
  const mine = `(select * from mail_facts where mail_account_id = $1 and not outbound and ${from} union all select * from mail_facts where mail_account_id = $1 and outbound and kind <> 'self' and ${to})`;
  const [ever] = await db.query(
    `select count(*)::int as n, min(at) as first, max(at) as last, ${NAME} as name, mode() within group (order by kind) filter (where not outbound) as kind from ${mine} f`, [range.accountId, key]);
  if (!ever || ever.n === 0) return null;
  const inRange = [range.accountId, key, range.start, range.end];
  const [row] = await db.query(
    `select count(*) filter (where not outbound)::int as received, count(*) filter (where outbound)::int as sent, count(distinct thread_id)::int as conversations, coalesce(sum(files), 0)::int as files
     from ${mine} f where at >= $3 and at < $4`, inRange);
  const weekly = await db.query(
    `select to_char(date_trunc('week', at at time zone $5), 'YYYY-MM-DD') as week, count(*) filter (where not outbound)::int as received, count(*) filter (where outbound)::int as sent
     from ${mine} f where at >= $3 and at < $4 group by 1`, [...inRange, range.timezone]);
  const people = by === "person" ? [] : await db.query(
    `select email, max(name) as name, sum(received)::int as received, sum(sent)::int as sent from (
       select person as email, max(person_name) as name, count(*) as received, 0 as sent from ${mine} f where at >= $3 and at < $4 and not outbound group by 1
       union all select r, null, 0, count(*) from ${mine} f, unnest(recipients) r where at >= $3 and at < $4 and outbound and split_part(r, '@', 2) = $2 group by 1) t
     group by 1 order by sum(received) + sum(sent) desc, 1 limit 50`, inRange);
  const filter = by === "person" ? { person: key } : { domain: key };
  const [yours, theirs] = await Promise.all([answersIn(db, range, "you", state, filter), answersIn(db, range, "them", state, filter)]);
  const byWeek = new Map(weekly.map((week) => [week.week, week]));
  return {
    by, value: key, name: by === "person" ? ever.name : null, first: ever.first, last: ever.last, kind: ever.kind && ever.kind !== "person" ? ever.kind : null,
    received: row.received, sent: row.sent, conversations: row.conversations, files: row.files,
    weeks: [...new Set(range.days.map(weekStart))].map((week) => ({ week, received: byWeek.get(week)?.received ?? 0, sent: byWeek.get(week)?.sent ?? 0 })),
    people: people as ContactReport["people"], yours: spreadOf(yours.map((a) => a.took), MIN_REPLIES_ONE), theirs: spreadOf(theirs.map((a) => a.took), MIN_REPLIES_ONE),
  };
}

export type ReportCategoryRow = { id: string | null; name: string; color: string | null; emails: number; senders: number; yours: Spread };
export type CategoryReport = { received: number; sorted: number; rows: ReportCategoryRow[] };

/** Received mail by the user's own sender categories, as they are now. Senders without one are one row, last. */
export async function categoryReport(db: Queryable, range: ReportRange, state: ReportState): Promise<CategoryReport> {
  const rows = await db.query(
    `with by_sender as (select person, count(*)::int as n from mail_facts where ${IN_RANGE} and not outbound and kind <> 'self' group by 1)
     select c.id, c.name, c.color, sum(b.n)::int as emails, count(*)::int as senders, array_agg(b.person) as people
     from by_sender b left join senders s on s.mail_account_id = $1 and s.email = b.person
       left join sender_category_assignments a on a.sender_id = s.id left join sender_categories c on c.id = a.category_id
     group by 1, 2, 3 order by c.id is null, emails desc, c.name`,
    args(range),
  );
  const answers = groupBy(await answersIn(db, range, "you", state), (answer) => answer.person);
  const received = rows.reduce((sum, row) => sum + row.emails, 0);
  return {
    received, sorted: received - (rows.find((row) => row.id === null)?.emails ?? 0),
    rows: rows.map((row) => ({
      id: row.id, name: row.name ?? "No category", color: row.color, emails: row.emails, senders: row.senders,
      yours: spreadOf((row.people as string[]).flatMap((person) => answers.get(person)?.map((answer) => answer.took) ?? []), MIN_REPLIES_ONE),
    })),
  };
}
