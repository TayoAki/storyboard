-- Sorting senders with AI, in batches, and what it was not sure about.

create table category_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  scope text not null check (scope in ('uncategorised', 'selected', 'new')),
  -- queued | running | done | cancelled | budget (stopped: daily AI budget reached) | failed
  status text not null default 'queued',
  total int not null default 0,
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index category_runs_account on category_runs(mail_account_id, created_at desc);
-- One run at a time per account, whoever asks.
create unique index category_runs_one_live on category_runs(mail_account_id) where status in ('queued', 'running');

create table category_run_items (
  run_id text not null references category_runs(id) on delete cascade,
  sender_id text not null references senders(id) on delete cascade,
  position int not null,
  -- pending | assigned | suggested | none (no category fits) | kept (already set by the user or a rule) | failed
  status text not null default 'pending',
  category_name text,
  confidence real,
  reason text,
  primary key (run_id, sender_id)
);
create index category_run_items_sender on category_run_items(sender_id);

create table sender_category_suggestions (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  sender_id text not null references senders(id) on delete cascade,
  category_id text not null references sender_categories(id) on delete cascade,
  confidence real not null,
  reason text,
  run_id text references category_runs(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed', 'outdated')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index sender_category_suggestions_open on sender_category_suggestions(sender_id) where status = 'open';
create index sender_category_suggestions_account on sender_category_suggestions(mail_account_id, status);

-- The latest subjects of a sender, for the AI step and the sender page.
create index if not exists decisions_account_sender on decisions(mail_account_id, lower(from_email), created_at desc);
