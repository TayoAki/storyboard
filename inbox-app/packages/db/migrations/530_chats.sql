-- Chats with the assistant. Each belongs to one person in one mailbox: nobody else in the team can open it.
create table assistant_chats (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  title text not null,
  messages jsonb not null default '[]',   -- what was said, and the cards. Not what was looked up in mail or apps.
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assistant_chats_mine on assistant_chats (mail_account_id, user_id, updated_at desc);
