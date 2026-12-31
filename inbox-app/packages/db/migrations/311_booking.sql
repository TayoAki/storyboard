-- The public booking page: /book/<handle>/<slug>.

-- Lets one constraint compare an account and a stretch of time. A "trusted"
-- extension since PostgreSQL 13: the database's owner may create it.
create extension if not exists btree_gist;

create table booking_pages (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  handle text not null unique,
  host_name text not null,
  intro text not null default '',
  enabled boolean not null default false,
  -- Most emails to guests in any 24 hours. Past it, bookings still work and the guest is told no email is coming.
  guest_email_cap int not null default 40 check (guest_email_cap between 0 and 200),
  tell_host boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table booking_types (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  calendar_id text references calendars(id) on delete set null,
  slug text not null,
  name text not null,
  description text not null default '',
  location text not null default '',
  minutes int not null check (minutes between 5 and 480),
  step_minutes int not null default 30 check (step_minutes between 5 and 480),
  buffer_before int not null default 0 check (buffer_before between 0 and 240),
  buffer_after int not null default 0 check (buffer_after between 0 and 240),
  notice_minutes int not null default 240 check (notice_minutes between 0 and 86400),
  horizon_days int not null default 30 check (horizon_days between 1 and 365),
  daily_limit int check (daily_limit between 1 and 50),
  -- Its own weekly hours, or null for the working hours.
  hours jsonb,
  enabled boolean not null default true,
  -- Who last published or changed it. It is public only while this person may send email from the mailbox; nobody: not public.
  published_by text references users(id) on delete set null,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mail_account_id, slug)
);

create table bookings (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  booking_type_id text references booking_types(id) on delete set null,
  event_id text references calendar_events(id) on delete set null,
  type_name text not null,
  location text not null default '',
  guest_name text not null,
  guest_email text not null,
  guest_note text not null default '',
  guest_timezone text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  buffer_before int not null default 0,
  buffer_after int not null default 0,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  cancelled_by text check (cancelled_by in ('guest', 'host')),
  cancel_reason text,
  cancelled_at timestamptz,
  -- Fingerprints of the two links in the guest's latest email. Each link does one thing.
  cancel_token_hash text unique,
  reschedule_token_hash text unique,
  revision int not null default 0,                  -- goes up each time it moves
  guest_moves int not null default 0,
  seen_at timestamptz,                              -- when the host first opened it
  source text not null default 'guest' check (source in ('guest', 'sample')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- The last word on double booking: two live bookings of one mailbox can never overlap, whatever the code does.
  constraint bookings_never_overlap exclude using gist (mail_account_id with =, tstzrange(starts_at, ends_at) with &&) where (status = 'confirmed')
);
create index bookings_account_idx on bookings (mail_account_id, starts_at);
create index bookings_type_idx on bookings (booking_type_id);
create index bookings_event_idx on bookings (event_id);
create index bookings_guest_idx on bookings (mail_account_id, guest_email, created_at);

create table booking_history (
  id bigserial primary key,
  booking_id text not null references bookings(id) on delete cascade,
  what text not null check (what in ('booked', 'moved', 'cancelled')),
  who text not null check (who in ('guest', 'host')),
  from_time timestamptz,
  to_time timestamptz,
  at timestamptz not null default now()
);
create index booking_history_idx on booking_history (booking_id, id);

-- Every email a booking causes. At most one per booking, kind, reader and revision, sent at most once.
create table booking_emails (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  booking_id text not null references bookings(id) on delete cascade,
  kind text not null check (kind in ('confirmed', 'moved', 'cancelled')),
  reader text not null check (reader in ('guest', 'host')),
  revision int not null,
  to_email text not null,
  subject text not null,
  -- Whose right to send this rests on: the host who acted, or whoever published the type a guest used. Checked again before sending.
  authorised_by text references users(id) on delete set null,
  body text,                                        -- wiped once sent: it holds the guest's links
  -- queued | sending | sent | failed | unknown (interrupted: never sent again on its own) | skipped
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'unknown', 'skipped')),
  note text,
  message_id text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (booking_id, kind, reader, revision)
);
create index booking_emails_cap_idx on booking_emails (mail_account_id, created_at) where reader = 'guest';

-- Counters for the public page. `bucket` names what is counted; an address is kept only as a fingerprint.
create table booking_rate_limits (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  used int not null default 0,
  primary key (mail_account_id, bucket, window_start)
);
create index booking_rate_limits_old_idx on booking_rate_limits (window_start);
