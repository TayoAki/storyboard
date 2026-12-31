-- The app's own calendars and events, and read-only copies of outside ones.

create table calendar_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  week_start smallint not null default 1 check (week_start in (0, 1, 6)),
  default_minutes int not null default 30 check (default_minutes between 5 and 480),
  -- {"1": [{"start": "09:00", "end": "17:00"}], ...}, in the account's time zone (account_settings.timezone).
  hours jsonb not null default '{"0":[],"1":[{"start":"09:00","end":"17:00"}],"2":[{"start":"09:00","end":"17:00"}],"3":[{"start":"09:00","end":"17:00"}],"4":[{"start":"09:00","end":"17:00"}],"5":[{"start":"09:00","end":"17:00"}],"6":[]}',
  updated_at timestamptz not null default now()
);

-- One date with other hours than its weekday. No hours: a day off.
create table calendar_day_hours (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  day date not null,
  hours jsonb not null default '[]',
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (mail_account_id, day)
);

-- A calendar service the person connected. The app only ever reads from it.
create table calendar_connections (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  provider text not null check (provider in ('sandbox', 'google', 'microsoft')),
  label text not null,
  status text not null default 'connecting' check (status in ('connecting', 'active', 'error')),
  -- Encrypted (AES-256-GCM, bound to this row). The code is wiped once it has been exchanged.
  auth_code_enc text,
  refresh_token_enc text,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index calendar_connections_account_idx on calendar_connections (mail_account_id);

create table calendars (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  color smallint not null default 1 check (color between 1 and 6),
  is_default boolean not null default false,
  visible boolean not null default true,
  -- Whether its events make the person busy for booking and "find a time".
  counts_busy boolean not null default true,
  -- Set on a copy of an outside calendar: its events cannot be changed here.
  connection_id text references calendar_connections(id) on delete cascade,
  external_id text,
  created_at timestamptz not null default now(),
  unique (connection_id, external_id)
);
create index calendars_account_idx on calendars (mail_account_id);
create unique index calendars_one_default on calendars (mail_account_id) where is_default;

create table calendar_imports (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  calendar_id text references calendars(id) on delete set null,
  file_name text not null,
  added int not null default 0,
  already_there int not null default 0,
  skipped jsonb not null default '[]',              -- [{title, reason}]
  warnings jsonb not null default '[]',
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index calendar_imports_account_idx on calendar_imports (mail_account_id, created_at desc);

create table calendar_events (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  calendar_id text not null references calendars(id) on delete cascade,
  uid text not null,                                -- the event's name in .ics files and outside calendars
  title text not null,
  description text not null default '',
  location text not null default '',
  all_day boolean not null default false,
  -- Instants. For an all-day event the dates below are what counts; these are its dates read in `timezone`.
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  start_date date,
  end_date date,                                    -- the day after the last one
  timezone text not null,                           -- the zone it was made in; a series repeats in this zone's wall-clock time
  repeat_rule text,                                 -- iCalendar RRULE text, or null
  repeat_ends_at timestamptz,                       -- when the last occurrence ends; null = never (or not repeating: see ends_at)
  exdates text[] not null default '{}',             -- occurrences taken out: ISO instants, or dates for an all-day series
  -- An occurrence that was changed on its own: the series it belongs to and which occurrence it replaces.
  series_id text references calendar_events(id) on delete cascade,
  occurrence_key text,
  busy boolean not null default true,
  tentative boolean not null default false,
  source text not null default 'person' check (source in ('person', 'import', 'booking', 'outside', 'sample')),
  import_id text references calendar_imports(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at >= starts_at),
  check (not all_day or (start_date is not null and end_date > start_date)),
  check ((series_id is null) = (occurrence_key is null))
);
create index calendar_events_when_idx on calendar_events (mail_account_id, starts_at, ends_at);
create index calendar_events_repeat_idx on calendar_events (mail_account_id) where repeat_rule is not null;
create index calendar_events_calendar_idx on calendar_events (calendar_id);
create index calendar_events_import_idx on calendar_events (import_id) where import_id is not null;
create unique index calendar_events_uid on calendar_events (calendar_id, uid, coalesce(occurrence_key, ''));
create unique index calendar_events_occurrence on calendar_events (series_id, occurrence_key) where series_id is not null;

create table calendar_event_people (
  event_id text not null references calendar_events(id) on delete cascade,
  email text not null,
  name text not null default '',
  organizer boolean not null default false,
  primary key (event_id, email)
);
create index calendar_event_people_email_idx on calendar_event_people (email);

-- The outside calendar a sandbox account can connect, so the connection can be tried without a real service.
create table sandbox_calendar_events (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  title text not null,
  location text not null default '',
  all_day boolean not null default false,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sandbox_calendar_events_idx on sandbox_calendar_events (mail_account_id, starts_at);
