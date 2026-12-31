create table users (
  id text primary key,
  email text not null unique,
  name text,
  created_at timestamptz not null default now()
);

create table mail_accounts (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  provider text not null,            -- sandbox | composio | gmail | outlook
  email text not null,
  external_id text,                  -- provider's connected-account id
  status text not null default 'active',
  created_at timestamptz not null default now(),
  unique (provider, email)
);

create table rules (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  kind text not null default 'standard',            -- standard | lead_source
  instructions text,
  conditions jsonb not null default '{}',
  match_mode text not null default 'all',           -- all | any
  trust_level text not null default 'auto_reversible',
  actions jsonb not null default '[]',              -- ordered [{type, params}]
  lead_source jsonb,                                -- {trustedSenders, template, dailyCap}
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (mail_account_id, name)
);

create table sender_patterns (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  rule_id text not null references rules(id) on delete cascade,
  field text not null,                              -- from | subject
  value text not null,
  exclude boolean not null default false,
  source text not null default 'user',              -- user | approved | rejected
  created_at timestamptz not null default now(),
  unique (rule_id, field, value)
);

-- Durable copy of every provider push, written before the push is acknowledged.
create table inbound_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  provider text not null,
  provider_event_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

-- One row per processed message: why something happened. No message bodies.
create table decisions (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  thread_id text not null,
  from_email text not null,
  subject text not null,
  rule_id text references rules(id) on delete set null,
  rule_name text,
  source text,                                      -- static | pattern | model
  reason text not null,
  confidence real,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  status text not null,                             -- planned | applied | awaiting_approval | no_match | skipped | failed
  created_at timestamptz not null default now(),
  unique (mail_account_id, message_id)
);

-- One row per action: what happened and how to reverse it.
create table actions_log (
  id text primary key,
  decision_id text not null references decisions(id) on delete cascade,
  position int not null,
  type text not null,
  tier int not null,
  params jsonb not null default '{}',
  -- pending | executing | applied | awaiting_approval | rejected | skipped | failed | undone | unknown
  status text not null,
  policy_reason text not null,
  error text,
  inverse jsonb,
  result jsonb,
  applied_at timestamptz,
  undone_at timestamptz
);
create index actions_log_decision on actions_log(decision_id);
create index actions_log_status on actions_log(status);

create table leads_contacted (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,
  action_id text not null,
  contacted_at timestamptz not null default now(),
  primary key (mail_account_id, email)
);

-- Postgres-backed job queue.
create table jobs (
  id bigserial primary key,
  type text not null,
  key text not null unique,                         -- idempotency key
  payload jsonb not null default '{}',
  status text not null default 'queued',            -- queued | running | done | dead
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_ready on jobs(status, run_at);

-- Development mailbox behind the "sandbox" mail provider. Not used in production.
create table sandbox_messages (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  kind text not null,                               -- inbound | sent | draft
  from_name text,
  from_email text not null,
  to_email text not null,
  subject text not null,
  body text not null,
  labels text[] not null default '{}',
  archived boolean not null default false,
  is_read boolean not null default false,
  starred boolean not null default false,
  auth_pass boolean not null default true,
  created_at timestamptz not null default now()
);
