-- This app as a tool server for other AI tools (/api/mcp), reached with the API keys the user already makes.

-- Reading is what the key's own "read" scope allows. Proposing is off for every key until a person turns it on here.
create table tool_server_keys (
  key_id text primary key references api_keys(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  may_propose boolean not null default false,
  updated_at timestamptz not null default now()
);

-- What a key asked for. The proposal itself is an action in the review queue.
create table tool_proposals (
  id text primary key,                               -- tpr_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  key_id text references api_keys(id) on delete set null,
  key_name text not null,
  action_id text not null references actions_log(id) on delete cascade,
  why text not null,                                 -- the other program's words, untrusted
  created_at timestamptz not null default now()
);
create index tool_proposals_account on tool_proposals(mail_account_id, created_at desc);
create index tool_proposals_action on tool_proposals(action_id);
