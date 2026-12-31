-- The user's own list of sender categories, and which sender is in which.

create table sender_categories (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,                               -- never contains "," or "|": rule conditions use them as separators
  description text,                                 -- what belongs here, in the user's words; also shown to the AI
  color text not null default 'grey',
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index sender_categories_name on sender_categories(mail_account_id, lower(name));

create table sender_category_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  auto_new boolean not null default false,          -- let the AI sort senders it has not seen before
  auto_new_since timestamptz,                       -- when that was turned on: only senders first seen later are sorted
  started_at timestamptz not null default now(),    -- when the starting list was created, so deleting it does not bring it back
  updated_at timestamptz not null default now()
);

-- At most one row per sender. category_id null: the user chose "no category", which rules and the AI must respect.
create table sender_category_assignments (
  sender_id text primary key references senders(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  category_id text references sender_categories(id) on delete cascade,
  source text not null check (source in ('user', 'rule', 'ai')),
  rule_id text references rules(id) on delete set null,
  confidence real,                                  -- AI only
  reason text,                                      -- AI only: one short sentence
  action_id text,                                   -- the rule action that set it, so an undo can tell whether it still applies
  run_id text,
  assigned_at timestamptz not null default now(),
  check (category_id is not null or source = 'user')
);
create index sender_category_assignments_category on sender_category_assignments(category_id);
create index sender_category_assignments_account on sender_category_assignments(mail_account_id);

-- Everything that changed, newest last. Names are copied so the record survives a rename or a delete.
create table sender_category_history (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  -- set | cleared | released | undone (about a sender); created | edited | renamed | merged | deleted (about a category)
  kind text not null,
  sender_id text references senders(id) on delete set null,
  sender_email text,
  before_name text,
  after_name text,
  source text not null check (source in ('user', 'rule', 'ai')),
  rule_name text,
  run_id text,
  action_id text,
  previous jsonb,                                   -- the assignment a rule action replaced, for its undo
  affected int,                                     -- senders or rules touched by a merge, rename or delete
  created_at timestamptz not null default now()
);
create index sender_category_history_account on sender_category_history(mail_account_id, id desc);
create index sender_category_history_sender on sender_category_history(sender_id, id desc);
create unique index sender_category_history_action on sender_category_history(action_id) where kind = 'set' and action_id is not null;
