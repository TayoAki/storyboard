-- How long the app keeps its own records. No row, or enabled = false: kept until deleted by hand.

create table retention_settings (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,
  enabled boolean not null default false,
  days int not null check (days between 30 and 3650),
  updated_at timestamptz not null default now(),
  primary key (mail_account_id, kind)
);

create table retention_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,
  days int not null,
  cutoff timestamptz not null,
  trigger text not null check (trigger in ('schedule', 'now')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'stopped')),
  expected int,                                     -- the count the person was shown, when they started it by hand
  removed int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index retention_runs_account on retention_runs(mail_account_id, created_at desc);
create unique index retention_runs_one_at_a_time on retention_runs(mail_account_id, kind) where status in ('queued', 'running');

-- What was exported and when. The file itself is made on request and never kept.
create table personal_exports (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  mailbox_emails text[] not null default '{}',
  tables int not null,
  rows int not null,
  bytes int not null,
  created_at timestamptz not null default now()
);
create index personal_exports_user on personal_exports(user_id, created_at desc);
