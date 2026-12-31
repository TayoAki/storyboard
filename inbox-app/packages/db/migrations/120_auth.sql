-- Sign-in, sessions and several mailboxes per person.

-- One row per signed-in browser. Only a SHA-256 hash of the cookie's token is
-- kept, so reading this table does not let anyone sign in.
create table sessions (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null unique,
  method text not null,                             -- dev | google
  user_agent text,
  -- The mailbox this browser is looking at. Checked against mailbox_members on
  -- every read, so a stale or foreign id simply falls back to the default.
  selected_mailbox_id text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_idx on sessions (user_id, last_used_at desc);
create index sessions_expiry_idx on sessions (expires_at);

-- An identity at an outside sign-in provider (Google's "sub"), linked to a user.
create table user_identities (
  provider text not null,
  subject text not null,
  user_id text not null references users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (provider, subject)
);
create index user_identities_user_idx on user_identities (user_id);

-- Who may use which mailbox. The column is named mailbox_id and has no foreign
-- key to mail_accounts on purpose: "delete my data" (packages/db/src/account-data.ts)
-- removes every row that links to a mail account by a mail_account_id column or
-- a foreign key, and it must leave the mailbox reachable by its owner. The two
-- triggers below keep the link correct instead.
create table mailbox_members (
  user_id text not null references users(id) on delete cascade,
  mailbox_id text not null,
  role text not null default 'owner',               -- owner (the only role today)
  label text,                                       -- this person's own name for the mailbox
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, mailbox_id)
);
create unique index mailbox_members_one_default on mailbox_members (user_id) where is_default;
create index mailbox_members_mailbox_idx on mailbox_members (mailbox_id);

insert into mailbox_members (user_id, mailbox_id, role, is_default, created_at)
select a.user_id, a.id, 'owner',
       a.id = (select b.id from mail_accounts b where b.user_id = a.user_id order by b.created_at, b.id limit 1),
       a.created_at
from mail_accounts a;

-- Every mail account gets its owner as a member the moment it is created, so
-- the seed script, the worker's tests and any other code that inserts into
-- mail_accounts keeps working unchanged.
create function mailbox_owner_membership() returns trigger language plpgsql as $$
begin
  insert into mailbox_members (user_id, mailbox_id, role, is_default)
  values (new.user_id, new.id, 'owner', not exists (select 1 from mailbox_members m where m.user_id = new.user_id and m.is_default))
  on conflict do nothing;
  return new;
end $$;
create trigger mail_accounts_owner_membership after insert on mail_accounts
  for each row execute function mailbox_owner_membership();

create function mailbox_membership_cleanup() returns trigger language plpgsql as $$
begin
  delete from mailbox_members where mailbox_id = old.id;
  return old;
end $$;
create trigger mail_accounts_membership_cleanup after delete on mail_accounts
  for each row execute function mailbox_membership_cleanup();

-- One attempt to connect a real mailbox through an outside service. Created
-- before the person is sent away; the return is only accepted for the same
-- person and the same connection id. Afterwards it is the record of what was
-- connected (which new-mail trigger, or why it failed).
create table mailbox_connect_attempts (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  provider text not null,                           -- composio
  connected_account_id text not null,
  status text not null default 'pending',           -- pending | completing | connected | failed
  mailbox_id text,
  trigger_id text,
  trigger_type text,                                -- webhook | poll
  error text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  completed_at timestamptz
);
create index mailbox_connect_attempts_user_idx on mailbox_connect_attempts (user_id, created_at desc);

-- Security-relevant events: sign-in, sign-out, a revoked session, a mailbox added or removed.
create table audit_events (
  id bigserial primary key,
  user_id text references users(id) on delete set null,
  kind text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_events_user_idx on audit_events (user_id, at desc);
