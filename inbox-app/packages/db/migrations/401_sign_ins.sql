-- Sign-in history. Kept for the same time as account events (see SECURITY_LOG_MONTHS in security-log.ts).

create table sign_ins (
  id bigserial primary key,
  user_id text not null references users(id) on delete cascade,
  kind text not null check (kind in ('signed_in', 'code_refused', 'locked')),
  session_id text,                                  -- no foreign key: the history outlives the session
  method text not null,
  second_step text check (second_step in ('code', 'recovery')),
  user_agent text,
  new_device boolean not null default false,
  acknowledged_at timestamptz,                      -- the person said a new device was theirs
  at timestamptz not null default now()
);
create index sign_ins_user on sign_ins(user_id, at desc);
create index sign_ins_at on sign_ins(at);

-- Browsers a person has signed in with, recognised by a random cookie of which only the hash is kept.
create table known_devices (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null,
  user_agent text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, token_hash)
);

create index audit_events_at on audit_events(at);
