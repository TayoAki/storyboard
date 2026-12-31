-- The mail client, deeper: how a person reads their mail, their inbox tabs and saved searches.

create table mail_preferences (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  -- plain | formatted. Plain text until the user chooses otherwise.
  body_format text not null default 'plain' check (body_format in ('plain', 'formatted')),
  -- ask | never. There is no "always": see mail_picture_senders.
  pictures text not null default 'ask' check (pictures in ('ask', 'never')),
  text_size int not null default 100 check (text_size in (100, 115, 130)),
  -- opened | by_hand
  mark_read text not null default 'opened' check (mark_read in ('opened', 'by_hand')),
  -- list | next: what comes after archiving or snoozing the open conversation
  after_done text not null default 'list' check (after_done in ('list', 'next')),
  translate_to text not null default 'English',
  shortcuts_on boolean not null default true,
  -- Only the ones the user changed: {"archive": "y"}
  shortcuts jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- People whose outside pictures the user wants to see without being asked each time.
create table mail_picture_senders (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, email)
);

create table mail_tabs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  position int not null,
  -- SearchFields in packages/core/src/mail-search.ts, without a view: a tab is always about the inbox.
  search jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index mail_tabs_name on mail_tabs(mail_account_id, lower(name));

create table mail_searches (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  search jsonb not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create unique index mail_searches_name on mail_searches(mail_account_id, lower(name));
