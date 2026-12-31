import type { Db } from "../db";
import { countHelpVote } from "../help-votes";
import { logAdmin, type AdminResult, type Operator } from "./log";

const PEOPLE = [
  { key: "harbour", email: "office@harbourlane.example", name: "Harbour Lane Bakery" },
  { key: "fennick", email: "mira@fennick.example", name: "Mira Fennick" },
  { key: "tallow", email: "desk@tallowstreet.example", name: "Tallow Street Studio" },
  { key: "quill", email: "jo@quillandpost.example", name: null },
];
const MODEL = "openai/gpt-4o-mini";

/**
 * Made-up customers with sandbox mailboxes, so these screens can be judged
 * full. Refused in production by the route. Pressing it again adds nothing.
 * The jobs are finished, dead or planned far ahead: nothing here ever runs.
 */
export async function fillAdminSample(db: Db, by: Operator): Promise<AdminResult> {
  return db.tx(async (tx): Promise<AdminResult> => {
    await tx.query("select pg_advisory_xact_lock(hashtext('admin-sample'))");
    if ((await tx.query("select 1 from users where id = 'sample_user_harbour'")).length) return { ok: true, already: true };
    for (const [index, person] of PEOPLE.entries()) {
      const box = `sample_box_${person.key}`;
      await tx.query("insert into users (id, email, name, created_at) values ($1, $2, $3, now() - make_interval(days => $4))", [`sample_user_${person.key}`, person.email, person.name, 40 - index * 9]);
      await tx.query("insert into mail_accounts (id, user_id, provider, email, status, created_at) values ($1, $2, 'sandbox', $3, $4, now() - make_interval(days => $5))", [box, `sample_user_${person.key}`, person.email, index === 3 ? "disconnected" : "active", 40 - index * 9]);
      await tx.query("insert into rules (id, mail_account_id, name, trust_level, kind, enabled) values ($1, $2, 'Sample rule', 'auto_reversible', 'standard', true), ($3, $2, 'Sample leads', 'suggest', 'lead_source', false)", [`${box}_r1`, box, `${box}_r2`]);
      await tx.query(
        `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, model, tokens_in, tokens_out, created_at)
         select $1 || '_d' || i, $1, 'sample_m' || i, 'sample_t' || i, 'someone@sample.example', 'Sample email', 'Sample', case when i % 9 = 0 then 'failed' when i % 4 = 0 then 'no_match' else 'applied' end,
           case when i % 3 = 0 then $2 end, case when i % 3 = 0 then 600 + i * 7 else 0 end, case when i % 3 = 0 then 40 + i else 0 end, now() - make_interval(hours => i * $3)
         from generate_series(1, 48) i`,
        [box, MODEL, 5 + index],
      );
      await tx.query(
        `insert into actions_log (id, decision_id, position, type, tier, status, policy_reason, error, applied_at)
         select d.id || '_a', d.id, 0, case when d.status = 'failed' then 'label' else 'archive' end, 1, case when d.status = 'failed' then 'failed' else 'applied' end, 'Sample',
           case when d.status = 'failed' then 'Request failed with status 429' end, d.created_at from decisions d where d.mail_account_id = $1 and d.status in ('applied', 'failed')`,
        [box],
      );
      await tx.query(
        `insert into jobs (type, key, payload, status, attempts, last_error, created_at, run_at, started_at, finished_at)
         select t.type, 'sample:' || $1 || ':' || t.n || ':' || i, jsonb_build_object('accountId', $1, 'messageId', 'sample_m' || i), t.status, t.tries, t.error, at, at, at + interval '1 second', at + make_interval(secs => 1 + (i * 7 + t.n) % (case when t.n = 2 then 95 else 6 end))
         from (values (1, 'process-message', 'done', 1, null), (2, 'reports-pass', 'done', 1, null), (3, 'process-message', 'dead', 5, 'connect ECONNREFUSED 192.0.2.10:443'), (4, 'send-digest', 'dead', 3, 'Request timed out')) t(n, type, status, tries, error)
         cross join lateral (select i, now() - make_interval(mins => i * 37 + t.n) as at from generate_series(1, case t.n when 1 then 30 when 2 then 6 else $2 end) i) times`,
        [box, index % 3],
      );
      await tx.query("insert into jobs (type, key, payload, run_at) values ('send-digest', 'sample:' || $1 || ':next', jsonb_build_object('accountId', $1), now() + interval '300 days')", [box]);
    }
    await tx.query("insert into admin_mailbox_pauses (mailbox_id, message, paused_by) values ('sample_box_tallow', 'We are looking into a problem with this mailbox. Your email is safe and nothing is lost.', $1)", [by.email]);
    await tx.query("insert into admin_incidents (id, title, severity, status, started_at, resolved_at, created_by) values ('sample_incident_1', 'Mail provider slow to answer', 'minor', 'resolved', now() - interval '9 days', now() - interval '9 days' + interval '95 minutes', $1), ('sample_incident_2', 'Reports take longer than usual', 'minor', 'watching', now() - interval '5 hours', null, $1)", [by.email]);
    await tx.query(
      `insert into admin_incident_notes (id, incident_id, body, status, by_email, at) values
       ('sample_note_1', 'sample_incident_1', 'Requests to the mail provider time out. Jobs retry by themselves.', 'open', $1, now() - interval '9 days'),
       ('sample_note_2', 'sample_incident_1', 'Back to normal. The queue is empty again.', 'resolved', $1, now() - interval '9 days' + interval '95 minutes'),
       ('sample_note_3', 'sample_incident_2', 'Two mailboxes have very long histories. Watching how long their passes take.', 'watching', $1, now() - interval '4 hours')`,
      [by.email],
    );
    await tx.query("insert into admin_announcements (id, title, body, tone, starts_at, ends_at, created_by) values ('sample_notice', 'Short pause on Sunday', 'The service is updated on Sunday between 6:00 and 6:15 UTC. Email that arrives then is handled right after.', 'info', now() - interval '3 days', now() - interval '1 day', $1)", [by.email]);
    for (const [article, answer, times] of [["when-something-fails", "yes", 14], ["when-something-fails", "no", 6], ["when-something-fails", "unclear", 4], ["insights-and-usage", "yes", 9], ["insights-and-usage", "no", 1]] as const) for (let i = 0; i < times; i++) await countHelpVote(tx, article, answer);
    await logAdmin(tx, by, { action: "sample_filled", targetKind: "sample", reason: "Filled the screens with sample data" });
    return { ok: true };
  });
}
