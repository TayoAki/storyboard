-- Two-step sign-in. A person who turned it on gets no session until the second step passes.

create table user_two_step (
  user_id text primary key references users(id) on delete cascade,
  secret_enc text not null,                         -- encrypted with APP_ENCRYPTION_KEY and bound to the user
  last_step bigint not null,                        -- time step of the last code used: it and every earlier one are refused
  enabled_at timestamptz not null default now()
);

-- A key shown on the set-up screen and not confirmed with a code yet. Does nothing until it is.
create table two_step_setups (
  user_id text primary key references users(id) on delete cascade,
  secret_enc text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table two_step_recovery_codes (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  code_hash text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  unique (user_id, code_hash)
);

-- The first step has passed and the second has not. Deliberately not a session: nothing that reads sessions looks here.
create table two_step_challenges (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  token_hash text not null unique,
  method text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index two_step_challenges_user on two_step_challenges(user_id);

-- Wrong codes, counted per person whichever browser or challenge they came from.
create table two_step_failures (
  id bigserial primary key,
  user_id text not null references users(id) on delete cascade,
  kind text not null check (kind in ('code', 'recovery')),
  at timestamptz not null default now()
);
create index two_step_failures_user on two_step_failures(user_id, kind, at);

-- A session whose person proved again, a moment ago, that they are there. Asked for before sensitive actions.
create table session_confirmations (
  session_id text primary key references sessions(id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  via text not null check (via in ('code', 'recovery'))
);

-- The last line of defence: whatever code creates a session, the database refuses one for a person with two-step
-- sign-in unless the same transaction says the second step passed (see createConfirmedSession in two-step.ts).
create function sessions_need_second_step() returns trigger language plpgsql as $$
begin
  if exists (select 1 from user_two_step where user_id = new.user_id)
     and coalesce(current_setting('app.second_step_user', true), '') <> new.user_id then
    raise exception 'two-step sign-in is on for this person and the second step has not passed';
  end if;
  return new;
end $$;
create trigger sessions_need_second_step before insert on sessions for each row execute function sessions_need_second_step();
