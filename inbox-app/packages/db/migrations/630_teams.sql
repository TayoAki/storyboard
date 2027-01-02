-- The assistant in Microsoft Teams, in the chat a person has with themselves.

create table teams_talks (
  id text primary key,
  connection_id text not null unique references tool_connections(id) on delete cascade,
  app_account_id text not null,                      -- the sign-in this was switched on for. Another one has to be switched on again
  user_id text not null unique references users(id) on delete cascade,  -- one each: two would both answer in the same chat
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  live boolean not null default true,
  every boolean not null default false,              -- answer everything written there, not only what starts with "Inbox"
  heard_until timestamptz not null default now(),
  active_until timestamptz,
  talk_chat text,
  talk_at timestamptz,
  cards text[] not null default '{}',                -- what "yes 1" means: the cards of the last answer
  next_at timestamptz not null default now(),
  failures int not null default 0,
  error text,
  sub_id text,                                       -- Microsoft tells us when something is written
  sub_hash text,
  sub_expires_at timestamptz,
  sub_retry_at timestamptz,
  pushed_at timestamptz,                             -- the last time it really did
  created_at timestamptz not null default now()
);
create index teams_talks_sub on teams_talks (sub_id);

-- Only what was said to the assistant, and its answers. Notes of the person's own are never written down. Gone after a day.
create table teams_messages (
  id text primary key,
  talk_id text not null references teams_talks(id) on delete cascade,
  ours boolean not null,
  remote_id text,
  body text not null,
  status text not null default 'new' check (status in ('new', 'taken', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  unique (talk_id, remote_id)
);
create index teams_messages_age on teams_messages (created_at);
