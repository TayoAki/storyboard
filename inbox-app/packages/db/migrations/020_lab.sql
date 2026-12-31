-- Test lab: dry runs of the rules against a typed email or recent mail, and backfill.
-- A dry run writes only to these two tables.
create table lab_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,                               -- custom | recent
  rule_scope text not null default 'all',           -- all | one
  rule_id text references rules(id) on delete set null,
  rule_name text,
  rule_was_off boolean not null default false,      -- the one rule was off and was treated as on
  message_limit int,                                -- recent: how many messages were asked for
  custom_email jsonb,                               -- custom: {from, fromName, subject, body, authPass}; body is removed when the run ends
  status text not null default 'queued',            -- queued | running | done | failed
  error text,
  total int not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  backfill_requested_at timestamptz
);
create index lab_runs_account on lab_runs(mail_account_id, created_at desc);

-- One row per email checked. No message bodies.
create table lab_results (
  id bigserial primary key,
  run_id text not null references lab_runs(id) on delete cascade,
  position int not null,                            -- oldest email first
  message_id text,                                  -- null for a typed email
  from_email text not null,
  subject text not null,
  received_at timestamptz,
  auth_pass boolean not null default true,
  matched boolean not null default false,
  rule_id text,
  rule_name text,
  source text,                                      -- static | pattern | model
  reason text not null,
  confidence real,
  actions jsonb not null default '[]',              -- [{type, tier, params, generated, verdict, reason}]
  lead jsonb,
  n_apply int not null default 0,
  n_ask int not null default 0,
  n_skip int not null default 0,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  model_calls int not null default 0,
  error text,                                       -- the email could not be checked
  had_decision boolean not null default false,      -- already handled when the run looked at it
  backfill_at timestamptz,                          -- "Apply to these emails" queued it
  unique (run_id, position)
);
