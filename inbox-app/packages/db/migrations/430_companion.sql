-- The assistant beside every screen: one row per AI answer, for the daily limit and the usage figures. What was said is not kept here.
create table companion_turns (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  user_id text references users(id) on delete set null,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index companion_turns_recent on companion_turns (mail_account_id, created_at desc);

-- One task given to the AI's web browser. It starts when a person presses Start, with the goal they saw.
create table browser_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  goal text not null,
  status text not null default 'queued' check (status in ('queued', 'preparing', 'working', 'needs_ok', 'done', 'failed', 'stopped')),
  -- The machine with the browser: which kind, and its name there. Cleared once it is thrown away.
  host text check (host in ('render', 'local')),
  session text,
  -- Sites on which the person allowed typing during this run.
  typing_hosts text[] not null default '{}',
  -- Which part of a long page is shown.
  part int not null default 0,
  found boolean,
  answer text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index browser_runs_recent on browser_runs (mail_account_id, created_at desc);
-- One browser at a time per person and mailbox.
create unique index browser_runs_one on browser_runs (mail_account_id, user_id) where status in ('queued', 'preparing', 'working', 'needs_ok');

create table browser_steps (
  id text primary key,
  run_id text not null references browser_runs(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  n int not null,
  action jsonb not null,
  -- What the step was about to touch, as the page described it, so that an OK given later is only used for the same thing.
  element jsonb,
  label text not null,
  question text,
  status text not null check (status in ('doing', 'waiting', 'allowed', 'done', 'failed', 'declined', 'refused')),
  note text,
  url text,
  title text,
  picture bytea,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  decided_by text references users(id) on delete set null,
  decided_at timestamptz,
  unique (run_id, n)
);
create index browser_steps_recent on browser_steps (mail_account_id, created_at desc);
