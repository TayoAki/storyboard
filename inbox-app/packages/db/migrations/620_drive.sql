-- Attachments saved in the person's own Google Drive or OneDrive.

create table drive_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  connection_id text references tool_connections(id) on delete set null,
  sample boolean not null default false,             -- a made-up drive, for looking at the screens
  auto boolean not null default false,               -- the AI looks at the files of new email
  ask boolean not null default false,                -- it always asks before it saves
  instructions text not null default '',
  problem text,                                      -- why the AI could not look lately
  updated_at timestamptz not null default now()
);

-- The only folders files may go to. Chosen by the person.
create table drive_folders (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  connection_id text references tool_connections(id) on delete cascade,  -- null: the made-up drive
  path text not null,
  about text not null default '',
  remote_id text,                                    -- its id in the drive. Null: not looked up or made yet
  created_at timestamptz not null default now()
);
create unique index drive_folders_path on drive_folders (mail_account_id, coalesce(connection_id, ''), lower(path));

create table drive_files (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  connection_id text references tool_connections(id) on delete set null,
  thread_id text not null,
  message_id text not null,
  file_id text not null,
  name text not null,
  type text not null,
  size int not null default 0,
  from_name text not null default '',
  subject text not null default '',
  received_at timestamptz not null,
  state text not null check (state in ('waiting', 'asking', 'skipped', 'saving', 'saved', 'moving', 'removing', 'removed', 'failed')),
  try_out boolean not null default false,            -- found with "Try it on recent email": always asked about
  source text not null default 'ai' check (source in ('ai', 'user')),
  folder_id text references drive_folders(id) on delete set null,
  folder_path text,                                  -- as it was called then
  move_to text references drive_folders(id) on delete set null,  -- while it is being moved
  refused text[] not null default '{}',              -- folders the person said it does not belong in
  confidence real,
  reason text,
  started_at timestamptz,                            -- when the file was handed over. A second start is never made by itself
  remote_id text,
  remote_url text,
  error text,
  created_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  unique (mail_account_id, message_id, file_id)
);
create index drive_files_state on drive_files (mail_account_id, state, changed_at desc);

create table drive_checks (                         -- what the AI used, one row for each question
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  model text not null,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now()
);
create index drive_checks_account on drive_checks (mail_account_id, created_at desc);

-- What a look into the drive found, for the screen that waits for it.
create table drive_looks (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  parent text,
  folders jsonb,                                     -- null: not answered yet
  error text,
  created_at timestamptz not null default now()
);

-- Where the browser goes after signing in to an app, when it was started from a screen other than the app's own.
alter table app_connect_attempts add column back text check (back in ('/attachments', '/channels/teams'));
