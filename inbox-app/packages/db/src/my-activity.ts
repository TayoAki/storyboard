import type { Queryable } from "./db";

/**
 * One person's own trail across the app: their account events, what they did in
 * teams, the rules they changed and the mail changes they asked for. Read from
 * the records those features keep, and only for mailboxes the person is still
 * in. What the app did by itself is not here; that is the Activity screen.
 */
export const MY_AREAS = ["account", "team", "rules", "mail"] as const;
export type MyArea = (typeof MY_AREAS)[number];
export type MyEvent = { area: MyArea; id: string; kind: string; detail: Record<string, unknown>; mailbox: string | null; at: Date };

/**
 * Rule history names people by name or address, not by id. A change is shown as
 * this person's only when nobody else in that mailbox goes by the same name.
 */
const EVENTS = `
  select 'account' as area, e.id::text as id, e.kind, e.detail, null::text as mailbox, e.at from audit_events e where e.user_id = $1
  union all
  select 'team', t.id::text, t.kind, t.detail || jsonb_build_object('subject', t.subject_name, 'self', t.subject_id = $1), b.email, t.at
    from team_events t join boxes b on b.id = t.mail_account_id where t.actor_id = $1
  union all
  select 'rules', v.id::text, v.change, jsonb_build_object('name', v.snapshot->>'name', 'ruleId', v.rule_id, 'assistant', v.actor_kind = 'assistant'), b.email, v.created_at
    from rule_versions v join boxes b on b.id = v.mail_account_id cross join me
    where v.actor_kind in ('person', 'assistant') and v.actor_label = me.label
      and not exists (select 1 from mailbox_members m join users u on u.id = m.user_id where m.mailbox_id = v.mail_account_id and m.user_id <> $1 and coalesce(nullif(trim(u.name), ''), u.email) = me.label)
  union all
  select 'mail', q.id, q.kind, jsonb_build_object('label', q.label, 'total', q.total, 'status', q.status), b.email, q.created_at
    from mailbox_batches q join boxes b on b.id = q.mail_account_id where q.requested_by = $1`;

export async function listMyActivity(db: Queryable, userId: string, options: { area?: MyArea; limit?: number; offset?: number } = {}): Promise<{ rows: MyEvent[]; total: number }> {
  const rows = await db.query(
    `with me as (select coalesce(nullif(trim(name), ''), email) as label from users where id = $1),
       boxes as (select a.id, a.email from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where m.user_id = $1)
     select x.*, count(*) over ()::int as total from (${EVENTS}) x where ($2::text is null or x.area = $2) order by x.at desc, x.area, x.id desc limit $3 offset $4`,
    [userId, options.area ?? null, options.limit ?? 50, options.offset ?? 0],
  );
  return { rows: rows.map((row) => ({ area: row.area, id: row.id, kind: row.kind, detail: row.detail ?? {}, mailbox: row.mailbox, at: row.at })), total: rows[0]?.total ?? 0 };
}
