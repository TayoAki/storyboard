import type { Queryable } from "../db";
import { adminQuery } from "./columns";
import { pauseDetails, type PauseRow } from "./pause";

/** Who uses the service, and how each mailbox is doing: names, dates and counts. */

export const PER_PAGE = 50;
const like = (text: string | undefined) => (text?.trim() ? `%${text.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%` : null);
const offset = (page: number | undefined) => (Math.max(1, page ?? 1) - 1) * PER_PAGE;

export type CustomerRow = { id: string; email: string; name: string | null; created_at: Date; mailboxes: number; last_seen: Date | null };
export async function listCustomers(db: Queryable, input: { search?: string; page?: number } = {}): Promise<{ rows: CustomerRow[]; total: number }> {
  const where = "where ($1::text is null or u.email ilike $1 or u.name ilike $1 or u.id ilike $1)";
  const [rows, [count]] = await Promise.all([
    adminQuery<CustomerRow>(
      db,
      `select u.id, u.email, u.name, u.created_at, (select count(*) from mailbox_members m where m.user_id = u.id)::int as mailboxes, (select max(s.last_used_at) from sessions s where s.user_id = u.id) as last_seen
       from users u ${where} order by u.created_at desc, u.id limit ${PER_PAGE} offset $2`,
      [like(input.search), offset(input.page)],
    ),
    adminQuery<{ n: number }>(db, `select count(*)::int as n from users u ${where}`, [like(input.search)]),
  ]);
  return { rows, total: count?.n ?? 0 };
}

export type CustomerDetail = CustomerRow & {
  identities: { provider: string; created_at: Date }[];
  sessions: { method: string; created_at: Date; last_used_at: Date; expires_at: Date }[];
  boxes: { id: string; email: string; provider: string; role: string; status: string; paused: boolean }[];
};
export async function personDetail(db: Queryable, id: string): Promise<CustomerDetail | null> {
  const [person] = await adminQuery<{ id: string; email: string; name: string | null; created_at: Date }>(db, "select u.id, u.email, u.name, u.created_at from users u where u.id = $1", [id]);
  if (!person) return null;
  const [identities, sessions, boxes] = await Promise.all([
    adminQuery<CustomerDetail["identities"][number]>(db, "select i.provider, i.created_at from user_identities i where i.user_id = $1 order by i.created_at", [id]),
    adminQuery<CustomerDetail["sessions"][number]>(db, "select s.method, s.created_at, s.last_used_at, s.expires_at from sessions s where s.user_id = $1 and s.expires_at > now() order by s.last_used_at desc limit 20", [id]),
    adminQuery<CustomerDetail["boxes"][number]>(
      db,
      `select a.id, a.email, a.provider, m.role, a.status, exists (select 1 from admin_mailbox_pauses p where p.mailbox_id = a.id) as paused
       from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where m.user_id = $1 order by a.created_at`,
      [id],
    ),
  ]);
  return { ...person, mailboxes: boxes.length, last_seen: sessions[0]?.last_used_at ?? null, identities, sessions, boxes };
}

export type MailboxRow = { id: string; email: string; provider: string; status: string; created_at: Date; paused: boolean; dead: number; waiting: number; last_email: Date | null };
export type MailboxFilter = { search?: string; state?: string; provider?: string; page?: number };
export async function listAllMailboxes(db: Queryable, input: MailboxFilter = {}): Promise<{ rows: MailboxRow[]; total: number; providers: string[] }> {
  const from = `from mail_accounts a left join admin_mailbox_pauses p on p.mailbox_id = a.id where ($1::text is null or a.email ilike $1 or a.id ilike $1) and ($2::text is null or a.provider = $2)
    and case $3::text when 'paused' then p.mailbox_id is not null when 'failing' then exists (select 1 from jobs d where d.mailbox_id = a.id and d.status = 'dead') when 'disconnected' then a.status <> 'active' else true end`;
  const args = [like(input.search), input.provider || null, input.state || null];
  const [rows, [count], providers] = await Promise.all([
    adminQuery<MailboxRow>(
      db,
      `select a.id, a.email, a.provider, a.status, a.created_at, p.mailbox_id is not null as paused,
         (select count(*) from jobs j where j.mailbox_id = a.id and j.status = 'dead')::int as dead, (select count(*) from jobs j where j.mailbox_id = a.id and j.status = 'queued')::int as waiting,
         (select max(d.created_at) from decisions d where d.mail_account_id = a.id) as last_email
       ${from} order by a.created_at desc, a.id limit ${PER_PAGE} offset $4`,
      [...args, offset(input.page)],
    ),
    adminQuery<{ n: number }>(db, `select count(*)::int as n ${from}`, args),
    adminQuery<{ provider: string }>(db, "select distinct a.provider from mail_accounts a order by a.provider"),
  ]);
  return { rows, total: count?.n ?? 0, providers: providers.map((row) => row.provider) };
}

type Count = { name: string; n: number };
export type MailboxDetail = {
  id: string; email: string; provider: string; status: string; created_at: Date; owner_id: string; timezone: string | null; budget: number | null;
  watch: { enabled: boolean; checked_at: Date | null; failing_since: Date | null } | null;
  pause: PauseRow | null; members: Count[]; rules: { kind: string; trust_level: string; active: number; inactive: number }[];
  /** Emails looked at per day for two weeks (UTC). */
  days: { day: string; emails: number; ai: number }[];
  decisions: Count[]; actions: { type: string; done: number; waiting: number; failed: number; unknown: number }[];
  jobs: Count[]; errors: { error_class: string; n: number }[]; last_email: Date | null; channels: { kind: string; status: string }[];
};

/** The support view. Counts and states only. Ask `lookAtCustomer` first: it writes the look down. */
export async function mailboxDetail(db: Queryable, id: string): Promise<MailboxDetail | null> {
  const [box] = await adminQuery(
    db,
    `select a.id, a.email, a.provider, a.status, a.created_at, a.user_id as owner_id, s.timezone, s.daily_token_budget as budget from mail_accounts a left join account_settings s on s.mail_account_id = a.id where a.id = $1`,
    [id],
  );
  if (!box) return null;
  const list = <T extends Record<string, any>>(sql: string) => adminQuery<T>(db, sql, [id]);
  const [pause, [watch], members, rules, days, decisions, actions, jobs, errors, [last], channels] = await Promise.all([
    pauseDetails(db, id),
    list<NonNullable<MailboxDetail["watch"]>>("select w.enabled, w.checked_at, w.failing_since from mailbox_watch w where w.mail_account_id = $1"),
    list<Count>("select m.role as name, count(*)::int as n from mailbox_members m where m.mailbox_id = $1 group by m.role order by m.role"),
    list<MailboxDetail["rules"][number]>("select r.kind, r.trust_level, count(*) filter (where r.enabled)::int as active, count(*) filter (where not r.enabled)::int as inactive from rules r where r.mail_account_id = $1 group by r.kind, r.trust_level order by r.kind, r.trust_level"),
    list<MailboxDetail["days"][number]>(
      `select to_char(g.day, 'YYYY-MM-DD') as day, count(d.id)::int as emails, count(d.model)::int as ai
       from generate_series((now() at time zone 'UTC')::date - 13, (now() at time zone 'UTC')::date, interval '1 day') g(day)
       left join decisions d on d.mail_account_id = $1 and (d.created_at at time zone 'UTC')::date = g.day::date group by g.day order by g.day`,
    ),
    list<Count>("select d.status as name, count(*)::int as n from decisions d where d.mail_account_id = $1 and d.created_at > now() - interval '30 days' group by d.status order by n desc"),
    list<MailboxDetail["actions"][number]>(
      `select a.type, count(*) filter (where a.status = 'applied')::int as done, count(*) filter (where a.status in ('awaiting_approval', 'scheduled', 'pending', 'executing'))::int as waiting,
         count(*) filter (where a.status = 'failed')::int as failed, count(*) filter (where a.status = 'unknown')::int as unknown
       from actions_log a join decisions d on d.id = a.decision_id where d.mail_account_id = $1 and d.created_at > now() - interval '30 days' group by a.type order by done desc, a.type`,
    ),
    list<Count>("select case when j.held_run_at is not null then 'held' else j.status end as name, count(*)::int as n from jobs j where j.mailbox_id = $1 and j.status <> 'done' group by 1 order by 1"),
    list<MailboxDetail["errors"][number]>("select j.error_class, count(*)::int as n from jobs j where j.mailbox_id = $1 and j.status <> 'done' and j.error_class is not null group by j.error_class order by n desc"),
    list<{ at: Date | null }>("select max(d.created_at) as at from decisions d where d.mail_account_id = $1"),
    list<{ kind: string; status: string }>("select c.kind, c.status from notify_channels c where c.mail_account_id = $1 order by c.kind"),
  ]);
  return { ...(box as any), pause, watch: watch ?? null, members, rules, days, decisions, actions, jobs, errors, last_email: last?.at ?? null, channels };
}
