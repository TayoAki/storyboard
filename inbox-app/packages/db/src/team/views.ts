import { may, scopeNeed } from "@app/core";
import { policyOf } from "../auth";
import type { Queryable } from "../db";

/** Numbers and lists for the team's own screens. Counts only; no mail is read. */

export type Workload = { userId: string; name: string; role: string; open: number; waiting: number; doneWeek: number; oldestOpenAt: string | null; decidedWeek: number; sentWeek: number };
export async function workload(db: Queryable, accountId: string): Promise<{ people: Workload[]; unassigned: { open: number; waiting: number; oldestOpenAt: string | null } }> {
  const rows = await db.query(
    `select u.id, coalesce(nullif(trim(u.name), ''), u.email) as name, m.role,
       count(c.thread_id) filter (where c.status = 'open')::int as open, count(c.thread_id) filter (where c.status = 'waiting')::int as waiting,
       count(c.thread_id) filter (where c.status = 'done' and c.status_at > now() - interval '7 days')::int as done_week,
       min(c.status_at) filter (where c.status = 'open') as oldest,
       (select count(*)::int from team_approvals t where t.mail_account_id = $1 and t.user_id = u.id and t.at > now() - interval '7 days') as decided_week,
       (select count(*)::int from mailbox_batches b where b.mail_account_id = $1 and b.requested_by = u.id and b.kind = 'send_draft' and b.status = 'sent' and b.finished_at > now() - interval '7 days') as sent_week
     from mailbox_members m join users u on u.id = m.user_id left join team_conversations c on c.mail_account_id = m.mailbox_id and c.assignee_id = u.id
     where m.mailbox_id = $1 group by u.id, m.role order by open desc, waiting desc, name`,
    [accountId],
  );
  const [none] = await db.query(
    `select count(*) filter (where status = 'open')::int as open, count(*) filter (where status = 'waiting')::int as waiting, min(status_at) filter (where status = 'open') as oldest
     from team_conversations where mail_account_id = $1 and assignee_id is null`,
    [accountId],
  );
  const iso = (value: any) => (value ? new Date(value).toISOString() : null);
  return {
    people: rows.map((row) => ({ userId: row.id, name: row.name, role: row.role, open: row.open, waiting: row.waiting, doneWeek: row.done_week, oldestOpenAt: iso(row.oldest), decidedWeek: row.decided_week, sentWeek: row.sent_week })),
    unassigned: { open: none!.open, waiting: none!.waiting, oldestOpenAt: iso(none!.oldest) },
  };
}

export type AccessReview = {
  keys: { id: string; name: string; prefix: string; owner: string; ownerId: string; scopes: string[]; /** What the key can really do today: never more than the person who made it. */ effective: string[]; lastUsedAt: string | null; expiresAt: string | null }[];
  chats: { id: string; name: string; kind: string; person: string | null; status: string }[];
  sends: { id: string; subject: string; person: string | null; sendAfter: string | null }[];
};
/** Every way in or out that is not a browser: keys, chats, and email waiting to go. */
export async function accessReview(db: Queryable, accountId: string): Promise<AccessReview> {
  const name = "coalesce(nullif(trim(u.name), ''), u.email)";
  const [keys, chats, sends] = await Promise.all([
    db.query(
      `select k.id, k.name, k.prefix, k.scopes, k.last_used_at, k.expires_at, k.created_by, ${name} as person, m.role, t.send_by, t.rules_by, t.replies_by from api_keys k join users u on u.id = k.created_by
         left join mailbox_members m on m.user_id = k.created_by and m.mailbox_id = k.mail_account_id left join team_settings t on t.mail_account_id = k.mail_account_id
       where k.mail_account_id = $1 and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) order by person, k.created_at`, [accountId]),
    db.query(`select c.id, c.name, c.kind, c.status, ${name} as person from notify_channels c left join users u on u.id = c.linked_user_id where c.mail_account_id = $1 and c.status <> 'removing' order by c.created_at`, [accountId]),
    db.query(
      `select b.id, b.send_after, s.subject, ${name} as person from mailbox_batches b left join compose_sends s on s.send_id = b.id left join users u on u.id = b.requested_by
       where b.mail_account_id = $1 and b.kind = 'send_draft' and b.status = 'queued' order by b.send_after nulls first limit 100`, [accountId]),
  ]);
  const iso = (value: any) => (value ? new Date(value).toISOString() : null);
  return {
    keys: keys.map((row) => ({
      id: row.id, name: row.name, prefix: row.prefix, owner: row.person, ownerId: row.created_by, scopes: row.scopes,
      effective: (row.scopes as string[]).filter((scope) => may(row.role ? { role: row.role, policy: policyOf(row) } : null, scopeNeed(scope))), lastUsedAt: iso(row.last_used_at), expiresAt: iso(row.expires_at),
    })),
    chats: chats.map((row) => ({ id: row.id, name: row.name, kind: row.kind, person: row.person, status: row.status })),
    sends: sends.map((row) => ({ id: row.id, subject: row.subject ?? "", person: row.person, sendAfter: iso(row.send_after) })),
  };
}

