-- Activity, review queue and failures: indexes for the list queries, and a log
-- of what the user did to an action (approve, reject, undo, retry, confirm).

-- Activity list: newest first per account, with a stable tie-break for cursors.
create index decisions_account_recent on decisions (mail_account_id, created_at desc, id desc);
create index decisions_account_status on decisions (mail_account_id, status, created_at desc, id desc);
create index decisions_account_rule on decisions (mail_account_id, rule_id, created_at desc, id desc);

-- "Has something I can still undo".
create index actions_log_undoable on actions_log (decision_id)
  where status = 'applied' and inverse is not null and undone_at is null;
-- Review queue and failures read a small slice of a large table.
create index actions_log_waiting on actions_log (decision_id) where status = 'awaiting_approval';
create index actions_log_broken on actions_log (decision_id) where status in ('failed', 'unknown');

-- Jobs for one action or one message (decision detail), and dead jobs (failures).
create index jobs_action on jobs ((payload->>'actionId'));
create index jobs_dead on jobs (finished_at desc) where status = 'dead';

create table action_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  decision_id text not null references decisions(id) on delete cascade,
  action_id text references actions_log(id) on delete cascade,
  -- approved | rejected | undo_requested | retry_requested | confirmed_sent | resend_requested
  kind text not null,
  actor text,                                       -- who did it (the account owner's address until sign-in exists)
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index action_events_decision on action_events (decision_id, created_at);
