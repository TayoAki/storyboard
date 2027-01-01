import type { Queryable } from "../db";
import { adminQuery } from "./columns";

/** What each word from admin_error_class (migration 350) means. The word is all that leaves the database. */
export const ERROR_WORDS: Record<string, { label: string; means: string }> = {
  interrupted: { label: "Interrupted", means: "The worker stopped in the middle." },
  no_handler: { label: "Unknown kind of job", means: "The worker is older than the web app, or a feature was removed." },
  not_configured: { label: "Not set up", means: "A setting is missing on the server. See Settings check." },
  ai_budget: { label: "AI budget used", means: "The mailbox reached its own daily limit." },
  rate_limited: { label: "Too many requests", means: "The other service asked us to slow down." },
  sign_in_expired: { label: "Sign-in expired", means: "The mailbox has to be connected again, or a key was revoked." },
  not_allowed: { label: "Not allowed", means: "The other service refused permission." },
  timed_out: { label: "Timed out", means: "No answer in time." },
  unreachable: { label: "Not reachable", means: "No connection to the other service." },
  service_down: { label: "Service down", means: "The other service answered that it is broken." },
  not_found: { label: "Not found", means: "Usually an email or draft that was deleted in the meantime." },
  bad_answer: { label: "Unusable answer", means: "The answer was not in the expected form." },
  database: { label: "Database error", means: "Most likely a fault in this app, or a missing migration." },
  other: { label: "Other", means: "It fits none of the known kinds. The full text is in the worker's own log." },
};
export const errorLabel = (word: string | null | undefined) => (word ? (ERROR_WORDS[word]?.label ?? "Other") : "None recorded");

const SOURCES = `
  select 'job' as source, null::text as provider, j.error_class, j.mailbox_id, j.finished_at as at from jobs j where j.status = 'dead'
  union all select 'mail', m.provider, a.error_class, d.mail_account_id, coalesce(a.applied_at, d.created_at) from actions_log a join decisions d on d.id = a.decision_id join mail_accounts m on m.id = d.mail_account_id where a.status in ('failed', 'unknown')
  union all select 'mail', m.provider, b.error_class, b.mail_account_id, coalesce(b.finished_at, b.created_at) from mailbox_batches b join mail_accounts m on m.id = b.mail_account_id where b.status in ('failed', 'unknown')
  union all select 'connect', c.provider, c.error_class, null, c.created_at from mailbox_connect_attempts c where c.status = 'failed'
  union all select 'notify', h.kind, n.error_class, n.mail_account_id, n.created_at from notify_messages n join notify_channels h on h.id = n.channel_id where n.status in ('failed', 'unknown')
  union all select 'ai', null, r.error_class, r.mail_account_id, r.created_at from rule_drafts r where r.error_class is not null
  union all select 'ai', null, f.error_class, f.mail_account_id, f.created_at from reply_followups f where f.error_class is not null
  union all select 'ai', null, p.error_class, p.mail_account_id, p.created_at from drafting_playground_runs p where p.error_class is not null
  union all select 'ai', null, s.error_class, s.mail_account_id, s.created_at from style_learning_runs s where s.error_class is not null
  union all select 'ai', null, c.error_class, c.mail_account_id, c.created_at from category_runs c where c.error_class is not null
  union all select 'ai', null, j.error_class, j.mail_account_id, j.created_at from project_runs j where j.error_class is not null
  union all select 'ai', null, x.error_class, t.mail_account_id, x.created_at from assistant_messages x join assistant_threads t on t.id = x.thread_id where x.error_class is not null
  union all select 'ai', null, w.error_class, w.mail_account_id, w.created_at from companion_turns w where w.error_class is not null`;

export type ErrorRow = { source: "job" | "mail" | "connect" | "notify" | "ai"; provider: string | null; error_class: string; times: number; mailboxes: number; last_at: Date };
/** Problems with outside services and with our own work, grouped by where and what. Read from what the app recorded, so a call that was retried and then worked is not counted. */
export async function serviceErrors(db: Queryable, days: number): Promise<{ rows: ErrorRow[]; perDay: { day: string; times: number }[]; watching: number }> {
  const [rows, perDay, [watch]] = await Promise.all([
    adminQuery<ErrorRow>(
      db,
      `select e.source, e.provider, coalesce(e.error_class, 'other') as error_class, count(*)::int as times, count(distinct e.mailbox_id)::int as mailboxes, max(e.at) as last_at
       from (${SOURCES}) e where e.at > now() - make_interval(days => $1) group by 1, 2, 3 order by times desc, last_at desc`,
      [days],
    ),
    adminQuery<{ day: string; times: number }>(
      db,
      `select to_char(g.day, 'YYYY-MM-DD') as day, count(e.at)::int as times
       from generate_series((now() at time zone 'UTC')::date - ($1::int - 1), (now() at time zone 'UTC')::date, interval '1 day') g(day)
       left join (${SOURCES}) e on (e.at at time zone 'UTC')::date = g.day::date group by g.day order by g.day`,
      [days],
    ),
    adminQuery<{ n: number }>(db, "select count(*)::int as n from mailbox_watch w where w.failing_since is not null"),
  ]);
  return { rows, perDay, watching: watch?.n ?? 0 };
}
