-- Drafts in the user's voice: a writing profile, saved replies, facts, and a
-- record of what was supplied to each draft. Everything here is the user's own
-- configuration or bookkeeping about it. No table keeps an email body: the
-- playground's pasted email is held only while its job runs, and style
-- learning stores the description the model wrote, never the mail it read.

create table writing_profiles (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null default true,              -- off: drafts get nothing from this feature
  your_name text,
  company text,
  greeting text,
  sign_off text,
  formality text not null default 'neutral' check (formality in ('formal', 'neutral', 'relaxed')),
  length text not null default 'short' check (length in ('short', 'medium', 'detailed')),
  languages text[] not null default '{}',
  never_say text,
  about text,
  signature text,
  learned_style text,                                 -- approved by the user; see style_learning_runs
  updated_at timestamptz not null default now()
);

create table saved_replies (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  title text not null,
  body text not null,
  tags text[] not null default '{}',
  use_when text,
  position int not null default 0,
  manual_uses int not null default 0,                 -- inserted by hand in the composer
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index saved_replies_account on saved_replies(mail_account_id, position);

create table drafting_facts (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  title text not null,
  body text not null,
  only_if_asked boolean not null default false,       -- "do not share unless asked"
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drafting_facts_account on drafting_facts(mail_account_id, position);

-- One row per reply the app drafted for a rule: what this feature supplied.
create table draft_context_uses (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  decision_id text not null unique references decisions(id) on delete cascade,
  profile_used boolean not null default false,
  created_at timestamptz not null default now()
);
create index draft_context_uses_account on draft_context_uses(mail_account_id, created_at desc);

-- The saved replies and facts supplied to that draft. `title` is kept so the
-- record still reads after the item is renamed or removed. `matched` holds the
-- few topic words the item shares with the email (words that are in the
-- user's own item), not the email's text.
create table draft_context_items (
  use_id text not null references draft_context_uses(id) on delete cascade,
  kind text not null check (kind in ('reply', 'fact')),
  item_id text not null,
  title text not null,
  matched text[] not null default '{}',
  position int not null default 0,
  primary key (use_id, kind, item_id)
);
create index draft_context_items_item on draft_context_items(item_id);

-- "Try a draft": the worker writes the reply with and without the profile.
create table drafting_playground_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  status text not null default 'working',             -- working | ready | failed
  guidance text,
  email jsonb,                                        -- {fromName, fromEmail, subject, body}; removed when the job ends
  with_profile text,
  without_profile text,
  supplied jsonb not null default '{"profile": false, "replies": [], "facts": []}',
  context_chars int not null default 0,
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index drafting_playground_runs_account on drafting_playground_runs(mail_account_id, created_at desc);

-- "Learn my style": one model call over the user's recent sent mail.
create table style_learning_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  status text not null default 'working',             -- working | ready | failed | accepted | discarded
  description text,                                   -- what the model wrote; cleared once the user decides
  emails_read int not null default 0,
  chars_sent int not null default 0,
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index style_learning_runs_account on style_learning_runs(mail_account_id, created_at desc);
-- One reading at a time, also when two requests arrive together.
create unique index style_learning_runs_one_working on style_learning_runs(mail_account_id) where status = 'working';
