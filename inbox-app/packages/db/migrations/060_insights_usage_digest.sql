-- Insights, usage and the daily digest.

-- Range scans for the insight and usage screens: one account, a span of days.
create index if not exists decisions_account_created on decisions(mail_account_id, created_at);
create index if not exists inbound_events_account_received on inbound_events(mail_account_id, received_at);
-- Actions applied in a period (digest, lead emails per day).
create index if not exists actions_log_applied_at on actions_log(applied_at);
-- Jobs of one account (reliability, digest scheduling).
create index if not exists jobs_account on jobs((payload->>'accountId'), type, status);

-- What the user pays per million tokens, entered by them. Without a row there is no cost figure.
create table model_prices (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  model text not null,
  input_per_million numeric(12,4) not null check (input_per_million >= 0),   -- US dollars
  output_per_million numeric(12,4) not null check (output_per_million >= 0), -- US dollars
  updated_at timestamptz not null default now(),
  primary key (mail_account_id, model)
);

create table digest_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null default false,
  send_time text not null default '08:00' check (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null default 'UTC',
  sections text[] not null default '{handled,waiting,failed,leads}',
  send_when_empty boolean not null default false,
  updated_at timestamptz not null default now()
);

-- One row per digest built: the daily ones and the "send one now" tests.
create table digests (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null check (kind in ('daily', 'test')),
  day date not null,                                  -- the local date it is for
  -- queued | sending | sent | skipped | failed | unknown
  status text not null,
  recipient text not null,                            -- always the account's own address
  subject text,
  body text,
  content jsonb,                                      -- sections and totals, for the history screen
  period_start timestamptz,
  period_end timestamptz,
  note text,                                          -- why it was skipped, or the error
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
-- The guarantee that a daily digest is never sent twice for the same day.
create unique index digests_one_daily_per_day on digests(mail_account_id, day) where kind = 'daily';
create index digests_account_created on digests(mail_account_id, created_at desc);
