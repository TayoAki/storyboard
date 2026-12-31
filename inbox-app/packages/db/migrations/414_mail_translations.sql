create table mail_translations (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  subject text not null default '',
  language text not null,
  -- working | done | failed
  status text not null default 'working' check (status in ('working', 'done', 'failed')),
  detected text,
  text text,
  -- The email was longer than what was translated.
  cut boolean not null default false,
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
-- One per email and language. Asking again after a failure starts the same one over.
create unique index mail_translations_one on mail_translations(mail_account_id, message_id, lower(language));
create index mail_translations_list on mail_translations(mail_account_id, created_at desc);
