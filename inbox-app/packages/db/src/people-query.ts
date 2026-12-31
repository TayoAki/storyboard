import { cleanPeopleFilter, type PeopleFilter } from "@app/core";
import type { Queryable } from "./db";
import type { ContactSource } from "./people";

/** Finding people: one filter, used by the list, saved segments, the export and "add to a sequence". */

export type PersonTag = { id: string; name: string; tone: string };
export type Owes = { by: "you" | "them"; since: Date; threadId: string; /** reply_threads id, for a link to the conversation's page. */ replyId: string; subject: string };
export type Person = {
  id: string; name: string | null; email: string; emails: string[]; companyId: string | null; companyName: string | null; jobTitle: string | null; phone: string | null; source: ContactSource;
  firstAt: Date | null; lastAt: Date | null; lastInAt: Date | null; lastOutAt: Date | null; emailsIn: number; emailsOut: number; createdAt: Date;
  tags: PersonTag[]; owes: Owes | null; openLeads: number; blocked: boolean;
};
export const PEOPLE_SORTS = ["last", "name", "emails", "company", "added"] as const;
export type PeopleSort = (typeof PEOPLE_SORTS)[number];

const ORDER: Record<PeopleSort, string> = {
  last: "s.last_at desc nulls last, c.id", name: "lower(coalesce(c.name, s.email)), c.id", emails: "s.emails_in + s.emails_out desc, c.id",
  company: "lower(co.name) nulls last, lower(coalesce(c.name, s.email)), c.id", added: "c.created_at desc, c.id",
};

/** `$1` is the account. Who owes whom comes from reply tracking: a conversation waiting for the user goes before one waiting for them. */
const FROM = `
  with s as (
    select contact_id, array_agg(email order by is_primary desc, email) as emails, (array_agg(email order by is_primary desc, email))[1] as email,
      min(first_at) as first_at, max(greatest(last_in_at, last_out_at)) as last_at, max(last_in_at) as last_in_at, max(last_out_at) as last_out_at,
      sum(emails_in)::int as emails_in, sum(emails_out)::int as emails_out
    from people_addresses where mail_account_id = $1 and contact_id is not null group by contact_id
  ), o as (
    select distinct on (a.contact_id) a.contact_id, t.id, t.state, t.since, t.thread_id, t.subject
    from reply_threads t join people_addresses a on a.mail_account_id = t.mail_account_id and a.email = t.contact_email
    where t.mail_account_id = $1 and t.state in ('needs_reply', 'waiting') and a.contact_id is not null
    order by a.contact_id, (t.state = 'needs_reply') desc, t.since
  )
  select %COLUMNS%
  from contacts c join s on s.contact_id = c.id left join o on o.contact_id = c.id left join companies co on co.id = c.company_id
  where c.mail_account_id = $1`;

const COLUMNS = `c.*, s.*, co.name as company_name, o.id as owes_id, o.state as owes_state, o.since as owes_since, o.thread_id as owes_thread, o.subject as owes_subject,
  (select count(*)::int from leads l where l.contact_id = c.id and l.closed_at is null) as open_leads,
  exists (select 1 from do_not_contact d where d.mail_account_id = $1 and (d.value = any(s.emails) or (d.kind = 'domain' and exists (select 1 from unnest(s.emails) e where split_part(e, '@', 2) = d.value or split_part(e, '@', 2) like '%.' || d.value)))) as blocked,
  coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'tone', t.tone) order by lower(t.name)) from contact_tags x join people_tags t on t.id = x.tag_id where x.contact_id = c.id), '[]') as tags`;

/** The filter as SQL conditions. Every value is a parameter. */
function conditions(filter: PeopleFilter, params: unknown[]): string {
  const p = (value: unknown) => `$${params.push(value)}`;
  const like = (text: string) => p(`%${text.replace(/[\\%_]/g, "\\$&")}%`);
  const parts: string[] = [];
  if (filter.q) {
    const text = like(filter.q);
    parts.push(`(c.name ilike ${text} or co.name ilike ${text} or c.job_title ilike ${text} or exists (select 1 from unnest(s.emails) e where e ilike ${text}))`);
  }
  if (filter.tags) parts.push(`exists (select 1 from contact_tags x where x.contact_id = c.id and x.tag_id = any(${p(filter.tags)}))`);
  if (filter.companyId) parts.push(`c.company_id = ${p(filter.companyId)}`);
  if (filter.owes) parts.push(`exists (select 1 from o x where x.contact_id = c.id and x.state = ${p(filter.owes === "you" ? "needs_reply" : "waiting")})`);
  if (filter.source) parts.push(`c.source = ${p(filter.source)}`);
  if (filter.quietDays) parts.push(`s.last_at < now() - make_interval(days => ${p(filter.quietDays)})`);
  if (filter.activeDays) parts.push(`s.last_at >= now() - make_interval(days => ${p(filter.activeDays)})`);
  if (filter.minEmails) parts.push(`s.emails_in + s.emails_out >= ${p(filter.minEmails)}`);
  if (filter.lead === "open") parts.push("exists (select 1 from leads l where l.contact_id = c.id and l.closed_at is null)");
  if (filter.lead === "none") parts.push("not exists (select 1 from leads l where l.contact_id = c.id)");
  if (filter.field) {
    const { id, op, value } = filter.field;
    const has = (extra = "") => `exists (select 1 from people_field_values v join people_fields f on f.id = v.field_id where f.id = ${p(id)} and f.mail_account_id = $1 and v.contact_id = c.id${extra})`;
    if (op === "empty") parts.push(`not ${has()}`);
    else if (op === "set") parts.push(has());
    else if (op === "is") parts.push(has(` and lower(v.value) = lower(${p(value)})`));
    else parts.push(has(` and v.value ilike ${like(value ?? "")}`));
  }
  return parts.map((part) => ` and ${part}`).join("");
}

const toPerson = (row: any): Person => ({
  id: row.id, name: row.name, email: row.email, emails: row.emails, companyId: row.company_id, companyName: row.company_name, jobTitle: row.job_title, phone: row.phone, source: row.source,
  firstAt: row.first_at, lastAt: row.last_at, lastInAt: row.last_in_at, lastOutAt: row.last_out_at, emailsIn: row.emails_in, emailsOut: row.emails_out, createdAt: row.created_at,
  tags: row.tags, openLeads: row.open_leads, blocked: row.blocked,
  owes: row.owes_id ? { by: row.owes_state === "needs_reply" ? "you" : "them", since: row.owes_since, threadId: row.owes_thread, replyId: row.owes_id, subject: row.owes_subject } : null,
});

export async function listPeople(db: Queryable, accountId: string, rawFilter: unknown = {}, opts: { sort?: PeopleSort; page?: number; pageSize?: number } = {}): Promise<{ people: Person[]; total: number }> {
  const filter = cleanPeopleFilter(rawFilter);
  const size = Math.max(1, Math.min(10_000, Math.floor(opts.pageSize ?? 50)));
  const params: unknown[] = [accountId];
  const where = conditions(filter, params);
  const [count] = await db.query<{ n: number }>(FROM.replace("%COLUMNS%", "count(*)::int as n") + where, params);
  const rows = await db.query(
    `${FROM.replace("%COLUMNS%", () => COLUMNS)}${where} order by ${ORDER[opts.sort ?? "last"]} limit $${params.length + 1} offset $${params.length + 2}`,
    [...params, size, (Math.max(1, Math.floor(opts.page ?? 1)) - 1) * size],
  );
  return { people: rows.map(toPerson), total: count!.n };
}

export async function getPerson(db: Queryable, accountId: string, id: string): Promise<Person | null> {
  const [row] = await db.query(`${FROM.replace("%COLUMNS%", () => COLUMNS)} and c.id = $2`, [accountId, id]);
  return row ? toPerson(row) : null;
}

/** People by name or address, for a "find a person" box. */
export async function findPeople(db: Queryable, accountId: string, q: string, limit = 20): Promise<{ id: string; name: string | null; email: string }[]> {
  return (await listPeople(db, accountId, { q }, { sort: "last", pageSize: limit })).people.map(({ id, name, email }) => ({ id, name, email }));
}

// ---- one person's history ---------------------------------------------------

export type TimelineEntry = {
  id: string; at: Date; /** mail_in | mail_out | app_sent | note, or the kind of a people_events row. */ kind: string; text: string;
  /** Set for an email: opens the conversation. */ threadId: string | null; by: string | null; leadId: string | null; enrollmentId: string | null; automatic?: boolean;
};

/**
 * What happened, newest first: emails both ways, what rules and sequences sent,
 * stage changes, merges and notes. With `leadId`, a person's own history limited to that lead and their mail since it began.
 */
export async function peopleTimeline(db: Queryable, accountId: string, contactId: string, opts: { leadId?: string; kind?: "mail" | "notes" | "changes"; page?: number; pageSize?: number } = {}): Promise<{ entries: TimelineEntry[]; total: number }> {
  const size = Math.max(1, Math.min(200, opts.pageSize ?? 50));
  const rows = await db.query(
    `with mine as (select email from people_addresses where mail_account_id = $1 and contact_id = $2),
     since as (select coalesce((select created_at - interval '1 day' from leads where id = $3 and mail_account_id = $1), '-infinity') as at),
     entries as (
       select 'm:' || m.message_id as id, m.at, case when m.direction = 'in' then 'mail_in' else 'mail_out' end as kind, m.subject as text, m.thread_id, null as by, null as lead_id, null as enrollment_id, m.automatic, 'mail' as grp
         from people_messages m, since where m.mail_account_id = $1 and m.email in (select email from mine) and m.at >= since.at
           and not exists (select 1 from sequence_sends q where q.mail_account_id = $1 and q.message_id = m.message_id and q.status = 'sent')
           and not exists (select 1 from actions_log al join decisions ld on ld.id = al.decision_id where ld.mail_account_id = $1 and al.type = 'send_lead_email' and al.result->>'messageId' = m.message_id)
       union all
       select 'a:' || a.id, a.applied_at, 'app_sent', 'Lead email sent by the rule “' || coalesce(a.rule_name, d.rule_name, 'deleted') || '”: ' || coalesce(a.params->>'subject', ''), null, null, null, null, false, 'mail'
         from actions_log a join decisions d on d.id = a.decision_id, since where d.mail_account_id = $1 and a.type = 'send_lead_email' and a.status = 'applied' and lower(a.params->>'to') in (select email from mine) and a.applied_at >= since.at
       union all
       select 'e:' || e.id, e.at, e.kind, e.text, null, coalesce(u.name, u.email), e.lead_id, e.enrollment_id, false, case when e.kind in ('step_sent', 'step_drafted') then 'mail' else 'changes' end
         from people_events e left join users u on u.id = e.actor_user_id
         where e.mail_account_id = $1 and (case when $3::text is null then e.contact_id = $2 else e.lead_id = $3 end)
       union all
       select 'n:' || n.id, n.created_at, 'note', n.body, null, coalesce(u.name, u.email), n.lead_id, null, false, 'notes'
         from people_notes n left join users u on u.id = n.author_user_id
         where n.mail_account_id = $1 and (n.lead_id = $3 or ($3::text is null and (n.contact_id = $2 or n.lead_id in (select id from leads where contact_id = $2))))
     )
     select *, count(*) over ()::int as total from entries where $4::text is null or grp = $4 order by at desc, id desc limit $5 offset $6`,
    [accountId, contactId, opts.leadId ?? null, opts.kind ?? null, size, (Math.max(1, opts.page ?? 1) - 1) * size],
  );
  return {
    total: rows[0]?.total ?? 0,
    entries: rows.map((row) => ({ id: row.id, at: row.at, kind: row.kind, text: row.text, threadId: row.thread_id, by: row.by, leadId: row.lead_id, enrollmentId: row.enrollment_id, automatic: row.automatic })),
  };
}

/** Emails each way per week, oldest first. */
export async function peopleWeeks(db: Queryable, accountId: string, who: { contactId?: string; companyId?: string }, weeks = 12): Promise<{ start: Date; received: number; sent: number }[]> {
  const rows = await db.query(
    `select w.start, count(distinct m.message_id) filter (where m.direction = 'in')::int as received, count(distinct m.message_id) filter (where m.direction = 'out')::int as sent
     from generate_series(date_trunc('week', now()) - make_interval(weeks => $4 - 1), date_trunc('week', now()), interval '1 week') as w(start)
     left join (select m.* from people_messages m join people_addresses a on a.mail_account_id = m.mail_account_id and a.email = m.email join contacts c on c.id = a.contact_id
                where m.mail_account_id = $1 and not m.automatic and ($2::text is null or c.id = $2) and ($3::text is null or c.company_id = $3)) m on m.at >= w.start and m.at < w.start + interval '1 week'
     group by w.start order by w.start`,
    [accountId, who.contactId ?? null, who.companyId ?? null, weeks],
  );
  return rows.map((row) => ({ start: row.start, received: row.received, sent: row.sent }));
}

// ---- companies --------------------------------------------------------------

export type Company = { id: string; name: string; domain: string | null; about: string | null; source: ContactSource; people: number; emailsIn: number; emailsOut: number; lastAt: Date | null; openLeads: number; createdAt: Date };
const COMPANY_SELECT = `select co.*, coalesce(p.people, 0)::int as people, coalesce(p.emails_in, 0)::int as emails_in, coalesce(p.emails_out, 0)::int as emails_out, p.last_at,
    (select count(*)::int from leads l join contacts c on c.id = l.contact_id where c.company_id = co.id and l.closed_at is null) as open_leads, count(*) over ()::int as total
  from companies co left join (
    select c.company_id, count(distinct c.id) as people, sum(a.emails_in) as emails_in, sum(a.emails_out) as emails_out, max(greatest(a.last_in_at, a.last_out_at)) as last_at
    from contacts c left join people_addresses a on a.contact_id = c.id where c.mail_account_id = $1 and c.company_id is not null group by c.company_id
  ) p on p.company_id = co.id where co.mail_account_id = $1`;
const toCompany = (row: any): Company => ({
  id: row.id, name: row.name, domain: row.domain, about: row.about, source: row.source, people: row.people, emailsIn: row.emails_in, emailsOut: row.emails_out, lastAt: row.last_at, openLeads: row.open_leads, createdAt: row.created_at,
});
export const COMPANY_SORTS = { last: "p.last_at desc nulls last, co.id", name: "lower(co.name), co.id", people: "people desc, co.id", emails: "coalesce(p.emails_in, 0) + coalesce(p.emails_out, 0) desc, co.id" } as const;

export async function listCompanies(db: Queryable, accountId: string, opts: { q?: string; sort?: keyof typeof COMPANY_SORTS; page?: number; pageSize?: number } = {}): Promise<{ companies: Company[]; total: number }> {
  const size = Math.max(1, Math.min(10_000, opts.pageSize ?? 50));
  const text = opts.q?.trim() ? `%${opts.q.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%` : null;
  const rows = await db.query(
    `${COMPANY_SELECT} and ($2::text is null or co.name ilike $2 or co.domain ilike $2) order by ${COMPANY_SORTS[opts.sort ?? "last"]} limit $3 offset $4`,
    [accountId, text, size, (Math.max(1, opts.page ?? 1) - 1) * size],
  );
  return { companies: rows.map(toCompany), total: rows[0]?.total ?? 0 };
}
export async function getCompany(db: Queryable, accountId: string, id: string): Promise<Company | null> {
  const [row] = await db.query(`${COMPANY_SELECT} and co.id = $2`, [accountId, id]);
  return row ? toCompany(row) : null;
}
export const companyChoices = (db: Queryable, accountId: string) => db.query<{ id: string; name: string }>("select id, name from companies where mail_account_id = $1 order by lower(name) limit 2000", [accountId]);
