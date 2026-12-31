-- Connected tools: other people's tool servers the user connected, what their tools say about themselves, saved steps for rules, and every call.

create table tool_connections (
  id text primary key,                               -- tcn_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  url text not null,                                 -- never changed: another address is another connection
  -- checking | ready | failed | paused (by the user)
  status text not null default 'checking',
  error text,                                        -- why the last check failed, in plain words
  secret_enc text,                                   -- a bearer token, AES-256-GCM (see notify/secrets.ts). Null: the server needs none
  secret_hint text,
  protocol text,                                     -- the protocol version it speaks. Null until the first good check
  server_name text,                                  -- what the server calls itself: shown, never relied on
  server_version text,
  left_out text[] not null default '{}',             -- tools the server lists that cannot be used here
  last_checked_at timestamptz,
  last_ok_at timestamptz,
  sample boolean not null default false,             -- made-up data for looking at the screens: never called
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tool_connections_account on tool_connections(mail_account_id, created_at);

-- A tool as its server describes it. All text here is the server's and is shown as text only.
create table tool_definitions (
  id text primary key,                               -- tdf_<uuid>
  connection_id text not null references tool_connections(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  title text,
  description text not null default '',
  input_schema json not null,                        -- json, not jsonb: keeps the order of the fields
  annotations json,
  fingerprint text not null,                         -- SHA-256 of everything the server says about it
  -- The user allows one exact description. When the server changes it, the two differ and the tool stops working until it is allowed again.
  allowed_fingerprint text,
  allowed_definition json,
  allowed_at timestamptz,
  changed_at timestamptz,
  gone_at timestamptz,                               -- the server no longer lists it
  first_seen_at timestamptz not null default now(),
  unique (connection_id, name)
);
create index tool_definitions_account on tool_definitions(mail_account_id);

-- One tool with where each value comes from. A rule's call_tool action names a step.
create table tool_steps (
  id text primary key,                               -- tst_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  tool_id text not null references tool_definitions(id) on delete cascade,
  name text not null,
  values_from json not null default '{}',            -- {field: {source, text}}, see core/tool-steps.ts
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tool_steps_account on tool_steps(mail_account_id, name);
create index tool_steps_tool on tool_steps(tool_id);

create table tool_calls (
  id text primary key,                               -- tcl_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  connection_id text references tool_connections(id) on delete set null,
  tool_id text references tool_definitions(id) on delete set null,
  step_id text references tool_steps(id) on delete set null,
  action_id text unique references actions_log(id) on delete cascade,   -- null: tried by hand
  -- Exactly what would be sent, frozen when the call was prepared.
  connection_name text not null,
  url text not null,
  tool_name text not null,
  tool_fingerprint text not null,
  arguments_text text not null,                      -- JSON, sent as it stands
  digest text not null,                              -- SHA-256 over the five fields above and the connection
  ai_fields text[] not null default '{}',            -- which values the AI wrote
  -- waiting | blocked (cannot be sent; `problem` says why) | approved | sending | done | tool_error | failed | unknown | rejected
  status text not null,
  problem text,
  approved_digest text,                              -- the digest of what the person was looking at
  approved_by text,
  approved_at timestamptz,
  attempts int not null default 0,
  result_text text,                                  -- untrusted: shown as text, never given to a model
  error text,
  http_status int,
  duration_ms int,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  sample boolean not null default false,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index tool_calls_account on tool_calls(mail_account_id, created_at desc);
create index tool_calls_waiting on tool_calls(mail_account_id) where status in ('waiting', 'blocked');
create index tool_calls_connection on tool_calls(connection_id, created_at desc);

-- What was shown may not change once it has been written down.
create function tool_call_frozen() returns trigger language plpgsql as $$
begin
  if (new.url, new.tool_name, new.tool_fingerprint, new.arguments_text, new.digest, new.mail_account_id) is distinct from (old.url, old.tool_name, old.tool_fingerprint, old.arguments_text, old.digest, old.mail_account_id) then
    raise exception 'A prepared tool call cannot be changed.';
  end if;
  return new;
end $$;
create trigger tool_call_frozen before update on tool_calls for each row execute function tool_call_frozen();

/*
 * A tool call may leave the review queue only through the screen that shows
 * the server, the tool and every value. Whatever else tries to approve one
 * (the general review queue, the API, a script) is stopped here.
 */
create function tool_call_approval() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from tool_calls c where c.action_id = new.id and c.status = 'approved' and c.approved_digest = c.digest) then
    raise exception 'Open Connected tools, Waiting to approve this. It shows exactly what would be sent, and to whom.';
  end if;
  return new;
end $$;
create trigger tool_call_approval_update before update of status on actions_log for each row
  when (new.type = 'call_tool' and old.status in ('awaiting_approval', 'planned') and new.status in ('pending', 'scheduled', 'executing', 'applied'))
  execute function tool_call_approval();
create trigger tool_call_approval_insert before insert on actions_log for each row
  when (new.type = 'call_tool' and new.status in ('pending', 'scheduled', 'executing'))
  execute function tool_call_approval();

-- Rejected in the review queue, or cancelled while it was scheduled: the call will not happen either.
create function tool_call_dropped() returns trigger language plpgsql as $$
begin
  update tool_calls set status = 'rejected', finished_at = now() where action_id = new.id and status in ('waiting', 'blocked', 'approved');
  return null;
end $$;
create trigger tool_call_dropped after update of status on actions_log for each row
  when (new.type = 'call_tool' and new.status in ('rejected', 'cancelled') and old.status is distinct from new.status)
  execute function tool_call_dropped();
