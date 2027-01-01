-- Apps: services connected through Composio. An app is a tool connection of
-- its own kind, so steps, frozen calls, approvals and the log are the same.

alter table tool_connections add column app text;                 -- the app's short name at Composio. Null: a tool server (MCP)
alter table tool_connections add column app_account_id text;      -- the connected account there. Null: the app needs no sign-in
alter table tool_connections add column lookups boolean not null default false; -- the assistant may use what only reads, without asking each time
alter table tool_connections add constraint tool_connections_app check (app_account_id is null or app is not null);
create unique index tool_connections_app_account on tool_connections(app_account_id);

-- The version of the action that was looked at, so that exactly this one is run.
alter table tool_definitions add column version text;

-- What can be connected. A copy, so the screens do not ask Composio every time.
create table app_catalog (
  slug text primary key,
  name text not null,
  description text not null default '',
  logo text,
  categories text[] not null default '{}',
  way text not null check (way in ('open', 'sign_in', 'key', 'setup')),   -- setup: the operator has to register an app of their own first
  scheme text,                                      -- which kind of sign-in is used
  managed boolean not null default false,           -- signed in through Composio's own registered app
  actions int not null default 0,
  rank int not null,                                -- the order Composio lists them in: the most used first
  listed_at timestamptz not null default now()
);
create index app_catalog_rank on app_catalog(rank);

-- Our own sign-in settings at Composio, one for each app. The project there may hold those of other products: only these are ever used.
create table app_auth_configs (
  slug text primary key,
  config_id text not null,
  own boolean not null default false,               -- made by the operator with their own registered app
  created_at timestamptz not null default now()
);

create table app_connect_attempts (
  id text primary key,                              -- apc_<uuid>
  connection_id text not null,                      -- the connection it will be, or the one it signs in again
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  app text not null,
  app_account_id text not null,
  status text not null default 'pending',           -- pending | completing | connected | failed
  error text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz
);
create index app_connect_attempts_account on app_connect_attempts(mail_account_id, created_at);

/*
 * However a connection goes (removed, signed in again, the whole mailbox
 * deleted), its access at Composio is given back. The worker does it.
 */
create function app_account_left() returns trigger language plpgsql as $$
begin
  if old.app_account_id is not null and (tg_op = 'DELETE' or new.app_account_id is distinct from old.app_account_id) then
    insert into jobs (type, key, payload, max_attempts)
      values ('app-disconnect', 'app-disconnect:' || old.app_account_id, jsonb_build_object('connectionId', old.id, 'appAccountId', old.app_account_id), 8)
      on conflict (key) do nothing;
  end if;
  return null;
end $$;
create trigger app_account_left after delete or update of app_account_id on tool_connections for each row execute function app_account_left();
