-- Working on conversations together. Nothing in these tables is ever part of an
-- email: no draft, reply, forward, digest or model prompt reads them.
-- apps/worker/test/team-comments.test.ts checks that.

create table team_conversations (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  subject text not null default '',                  -- as it was when the team first touched it, for lists
  who text not null default '',                      -- the other side, for lists
  assignee_id text references users(id) on delete set null,
  assigned_at timestamptz,
  status text not null default 'open' check (status in ('open', 'waiting', 'done')),
  status_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (mail_account_id, thread_id)
);
create index team_conversations_assignee on team_conversations (mail_account_id, assignee_id, status);

create table team_comments (
  id text primary key,                               -- tc_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  author_id text references users(id) on delete set null,
  author_name text not null,
  body text not null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz                             -- the text is emptied at the same time
);
create index team_comments_thread on team_comments (mail_account_id, thread_id, created_at);

create table team_mentions (
  comment_id text not null references team_comments(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  seen_at timestamptz,
  primary key (comment_id, user_id)
);
create index team_mentions_user on team_mentions (user_id) where seen_at is null;

-- Who is looking at or answering a conversation right now. Rows older than a minute mean nothing.
create table team_presence (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  user_id text not null references users(id) on delete cascade,
  doing text not null check (doing in ('reading', 'replying')),
  at timestamptz not null default now(),
  primary key (mail_account_id, thread_id, user_id)
);
