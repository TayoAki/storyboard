import type { Queryable } from "./db";
import type { InsightRange } from "./insights";

/** What the analytics page and the lists of senders count about the mail itself (not about the rules). */

const params = (range: InsightRange) => [range.accountId, range.start, range.end];
const OWN = "status = 'skipped' and reason = 'Sent by the account owner'";

export type MailDay = { day: string; received: number; read: number; archived: number; sent: number };

/**
 * Received, read, archived and sent per day, every day of the range included.
 * `history`: the reports are on, so the mail from before the app was connected
 * is known too. Without them it counts what the app has handled itself.
 */
export async function mailPerDay(db: Queryable, range: InsightRange, history: boolean): Promise<MailDay[]> {
  const source = history
    ? "select at, outbound, read, put_away from mail_facts where mail_account_id = $1 and at >= $2 and at < $3 and kind <> 'self'"
    : `select received_at as at, false as outbound, read, put_away from sender_messages where mail_account_id = $1 and received_at >= $2 and received_at < $3
       union all select created_at, true, null, null from decisions where mail_account_id = $1 and created_at >= $2 and created_at < $3 and ${OWN}`;
  const rows = await db.query<MailDay>(
    `select to_char(at at time zone $4, 'YYYY-MM-DD') as day, count(*) filter (where not outbound)::int as received, count(*) filter (where not outbound and read)::int as read,
       count(*) filter (where not outbound and put_away)::int as archived, count(*) filter (where outbound)::int as sent
     from (${source}) m group by 1`,
    [...params(range), range.timezone],
  );
  const known = new Map(rows.map((row) => [row.day, row]));
  return range.days.map((day) => known.get(day) ?? { day, received: 0, read: 0, archived: 0, sent: 0 });
}

export type MailCount = { address: string; name: string | null; count: number };
export type TopMail = { senders: MailCount[]; domains: MailCount[]; /** Null without the reports: who you write to is not known. */ recipients: MailCount[] | null };

/** Who the mail came from and went to, most first. An email to three people counts once for each of them. */
export async function topMail(db: Queryable, range: InsightRange, history: boolean, limit = 50): Promise<TopMail> {
  const source = history
    ? "select person as address, domain, person_name as name, at from mail_facts where mail_account_id = $1 and at >= $2 and at < $3 and not outbound and kind <> 'self'"
    : "select s.email as address, s.domain, s.name, m.received_at as at from sender_messages m join senders s on s.id = m.sender_id where m.mail_account_id = $1 and m.received_at >= $2 and m.received_at < $3";
  const args = [...params(range), limit];
  const [senders, domains, recipients] = await Promise.all([
    db.query<MailCount>(`select address, (array_agg(name order by at desc) filter (where name is not null))[1] as name, count(*)::int as count from (${source}) m where address <> '' group by 1 order by 3 desc, 1 limit $4`, args),
    db.query<MailCount>(`select domain as address, null as name, count(*)::int as count from (${source}) m where domain <> '' group by 1 order by 3 desc, 1 limit $4`, args),
    history
      ? db.query<MailCount>(
          `select r.address, (select person_name from mail_facts p where p.mail_account_id = $1 and p.person = r.address and not p.outbound and p.person_name is not null order by p.at desc limit 1) as name, r.count
           from (select to_whom as address, count(*)::int as count from mail_facts, unnest(recipients) as to_whom where mail_account_id = $1 and at >= $2 and at < $3 and outbound and kind <> 'self' group by 1 order by 2 desc, 1 limit $4) r
           order by r.count desc, r.address`, args)
      : Promise.resolve(null),
  ]);
  return { senders, domains, recipients };
}

/** The day of the oldest email known, for "all time". Null when there is none. */
export async function oldestMailDay(db: Queryable, accountId: string, timezone: string): Promise<string | null> {
  const [row] = await db.query<{ day: string | null }>(
    `select to_char(least((select min(at) from mail_facts where mail_account_id = $1), (select min(received_at) from sender_messages where mail_account_id = $1)) at time zone $2, 'YYYY-MM-DD') as day`, [accountId, timezone]);
  return row?.day ?? null;
}

export type SenderVolume = {
  emails: number;
  read: number;
  /** Of how many it is known whether they were read. */
  readKnown: number;
  /** Still in the inbox, as far as is known. */
  inbox: number;
  unread: number;
};

/** Emails per sender over the last `days` days, or ever. Senders without any in that time are left out. */
export async function senderVolumes(db: Queryable, accountId: string, days: number | null = null): Promise<Record<string, SenderVolume>> {
  const rows = await db.query<SenderVolume & { id: string }>(
    `select sender_id as id, count(*)::int as emails, count(*) filter (where read)::int as read, count(read)::int as "readKnown", count(*) filter (where put_away is not true)::int as inbox, count(*) filter (where read is not true)::int as unread
     from sender_messages where mail_account_id = $1 and ($2::int is null or received_at >= now() - make_interval(days => $2)) group by 1`, [accountId, days]);
  return Object.fromEntries(rows.map(({ id, ...volume }) => [id, volume]));
}
