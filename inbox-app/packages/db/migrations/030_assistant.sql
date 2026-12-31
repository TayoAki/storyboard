-- Plain-English rule drafting and the assistant chat.
-- Nothing in these tables changes a rule or a mailbox: they hold requests, the
-- model's checked suggestions, and what the user decided about each.

-- One request to turn a sentence into a rule. The worker fills in the proposal.
create table rule_drafts (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  request text not null,
  feedback text,                                    -- what the user said was wrong with the previous draft
  previous_id text references rule_drafts(id) on delete set null,
  status text not null default 'working',           -- working | ready | failed
  proposal jsonb,                                   -- {rule, explanation, unsure}
  error text,
  outcome text,                                     -- accepted | discarded (set by the user)
  rule_id text,                                     -- the rule created on accept
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index rule_drafts_account on rule_drafts(mail_account_id, created_at desc);

create table assistant_threads (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assistant_threads_account on assistant_threads(mail_account_id, updated_at desc);

create table assistant_messages (
  id text primary key,
  thread_id text not null references assistant_threads(id) on delete cascade,
  role text not null,                               -- user | assistant
  content text not null default '',
  status text not null default 'done',              -- working | done | failed (assistant messages only)
  facts jsonb not null default '[]',                -- what the answer was based on: [{ref, kind, title, detail}]
  notes jsonb not null default '[]',                -- suggestions the checks dropped, in plain words
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now()
);
create index assistant_messages_thread on assistant_messages(thread_id, created_at);

-- A change the assistant suggested. It stays "open" until the user confirms or dismisses it.
create table assistant_proposals (
  id text primary key,
  message_id text not null references assistant_messages(id) on delete cascade,
  position int not null,
  kind text not null,                               -- create_rule | set_rule_enabled | adjust_rule
  payload jsonb not null,
  status text not null default 'open',              -- open | accepted | dismissed
  rule_id text,                                     -- the rule created or changed on accept
  decided_at timestamptz
);
create index assistant_proposals_message on assistant_proposals(message_id);
