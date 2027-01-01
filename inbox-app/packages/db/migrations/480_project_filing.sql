-- Projects hold conversations and files as well as tasks, and the AI can file new email into them.

alter table task_projects add column position int not null default 0;
alter table task_projects add column pinned_at timestamptz;                -- shown in the mail sidebar
update task_projects p set position = o.n from (select id, row_number() over (partition by mail_account_id order by lower(name)) - 1 as n from task_projects) o where o.id = p.id;

create table project_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  auto boolean not null default false,                -- the AI files new email by itself
  naming text not null default 'month' check (naming in ('month', 'day', 'name', 'original')),
  updated_at timestamptz not null default now()
);

-- At most one project per conversation. A row without a project says that it was looked at, or that the person wants it in none.
create table project_threads (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  project_id text references task_projects(id) on delete cascade,
  state text not null check (state in ('waiting', 'filed', 'asking', 'none')),
  source text not null check (source in ('user', 'ai')),
  confidence real,
  reason text,
  refused text[] not null default '{}',               -- projects the person said it does not belong to
  subject text not null default '',
  from_name text not null default '',
  from_email text not null default '',
  last_at timestamptz,
  read_at timestamptz,                                -- when its subject and files were last copied; null: still to do
  filed_at timestamptz not null default now(),
  primary key (mail_account_id, thread_id),
  check ((state in ('filed', 'asking')) = (project_id is not null))
);
create index project_threads_project on project_threads (project_id, last_at desc);
create index project_threads_state on project_threads (mail_account_id, state, filed_at);

-- The files that came with those conversations. Names only: the content stays in the mailbox.
create table project_files (
  mail_account_id text not null,
  thread_id text not null,
  message_id text not null,
  file_id text not null,
  name text not null,
  own_name text,                                      -- the name the person gave it here
  type text not null,
  size int not null default 0,
  from_name text not null default '',
  subject text not null default '',
  received_at timestamptz not null,
  primary key (mail_account_id, message_id, file_id),
  foreign key (mail_account_id, thread_id) references project_threads (mail_account_id, thread_id) on delete cascade
);
create index project_files_thread on project_files (mail_account_id, thread_id);

-- Each time the AI looked: for a first list of projects ("suggest"), or to file email ("file").
create table project_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null check (kind in ('suggest', 'file')),
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'done', 'failed')),
  proposal jsonb,
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index project_runs_account on project_runs (mail_account_id, created_at desc);
