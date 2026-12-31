-- What a person writes down around a meeting. The meeting itself usually is a calendar event:
-- a row here appears the first time something is written for it. Nothing here goes when the event goes.

create table meetings (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  origin text not null check (origin in ('calendar', 'own')),
  -- The calendar event (for one date of a repeating event: the series), and which date of it. '' for a single event.
  event_id text references calendar_events(id) on delete set null,
  occurrence_key text not null default '',
  -- The repeating event this belongs or belonged to. Kept when the event is deleted, so its meetings stay together.
  series_ref text,
  -- Copied from the event whenever something is written, and once more just before the event is deleted.
  title text not null,
  location text not null default '',
  all_day boolean not null default false,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  start_date date,
  end_date date,
  unlinked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at >= starts_at)
);
create unique index meetings_event_idx on meetings (event_id, occurrence_key) where event_id is not null;
create index meetings_account_idx on meetings (mail_account_id, starts_at);
create index meetings_series_idx on meetings (mail_account_id, series_ref) where series_ref is not null;

create table meeting_people (
  meeting_id text not null references meetings(id) on delete cascade,
  email text not null,
  name text not null default '',
  primary key (meeting_id, email)
);
create index meeting_people_email_idx on meeting_people (email);

create table meeting_notes (
  id text primary key,
  meeting_id text not null references meetings(id) on delete cascade,
  body text not null,
  version int not null default 1,
  created_by text references users(id) on delete set null,
  author text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index meeting_notes_meeting_idx on meeting_notes (meeting_id);
-- Every version a note ever had, so neither a colleague's edit nor a slip of the hand loses text.
create table meeting_note_versions (
  note_id text not null references meeting_notes(id) on delete cascade,
  version int not null,
  body text not null,
  saved_by text not null default '',
  saved_at timestamptz not null default now(),
  primary key (note_id, version)
);

create table meeting_agenda_items (
  id text primary key,
  meeting_id text not null references meetings(id) on delete cascade,
  position int not null,
  text text not null,
  minutes int check (minutes between 1 and 480),
  done boolean not null default false
);
create index meeting_agenda_items_idx on meeting_agenda_items (meeting_id, position);

create table meeting_decisions (
  id text primary key,
  meeting_id text not null references meetings(id) on delete cascade,
  text text not null,
  reversed_at timestamptz,
  created_at timestamptz not null default now()
);
create index meeting_decisions_idx on meeting_decisions (meeting_id);

create table meeting_actions (
  id text primary key,
  meeting_id text not null references meetings(id) on delete cascade,
  text text not null,
  -- Null: the mailbox's own side.
  owner_email text,
  owner_name text not null default '',
  due_on date,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index meeting_actions_idx on meeting_actions (meeting_id);
create index meeting_actions_open_idx on meeting_actions (due_on) where done_at is null;

create table meeting_templates (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  about text not null default '',
  items jsonb not null default '[]',               -- [{text, minutes}]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index meeting_templates_account_idx on meeting_templates (mail_account_id);

create table meeting_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  months_back int not null default 12 check (months_back between 1 and 36),
  -- Addresses or @domains whose mail is never read for a preparation.
  skip_people text[] not null default '{}',
  updated_at timestamptz not null default now()
);

-- A preparation. It holds short extracts of emails, each checked against the email before it was stored.
create table meeting_briefs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  meeting_id text not null references meetings(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'working', 'done', 'failed')),
  error text,
  -- Why there are no statements by the AI, when there are none for a reason other than "nothing found".
  ai_skipped text,
  coverage jsonb,
  last_said jsonb not null default '[]',
  items jsonb not null default '[]',
  unproven int not null default 0,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  requested_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index meeting_briefs_meeting_idx on meeting_briefs (meeting_id, created_at desc);
create index meeting_briefs_account_idx on meeting_briefs (mail_account_id, created_at);
create unique index meeting_briefs_one_live on meeting_briefs (meeting_id) where status in ('queued', 'working');

-- Follow-up emails made as drafts. The text is in the draft, not here.
create table meeting_followups (
  id text primary key,
  meeting_id text not null references meetings(id) on delete cascade,
  batch_id text not null,
  recipients text[] not null,
  subject text not null,
  created_at timestamptz not null default now()
);
create index meeting_followups_idx on meeting_followups (meeting_id);

-- However an event goes (by hand, with its calendar, an undone import, a cancelled booking, an outside
-- calendar that no longer has it), its meeting first takes over the title, the time and the people.
create function meeting_takes_over(event calendar_events, target text, target_key text, with_times boolean) returns void language plpgsql as $$
begin
  update meetings set title = event.title, location = event.location, updated_at = now() where event_id = target and occurrence_key = target_key;
  if with_times then
    update meetings set all_day = event.all_day, starts_at = event.starts_at, ends_at = event.ends_at, start_date = event.start_date, end_date = event.end_date where event_id = target and occurrence_key = target_key;
  end if;
  delete from meeting_people where meeting_id in (select id from meetings where event_id = target and occurrence_key = target_key);
  insert into meeting_people (meeting_id, email, name)
    select m.id, p.email, p.name from meetings m, calendar_event_people p where m.event_id = target and m.occurrence_key = target_key and p.event_id = event.id on conflict do nothing;
end $$;

create function meetings_outlive_event() returns trigger language plpgsql as $$
declare
  kept record;
  stand_in calendar_events;
begin
  -- The whole mailbox is being deleted, and its meetings with it.
  if not exists (select 1 from mail_accounts where id = old.mail_account_id) then return old; end if;
  if old.series_id is not null then
    perform meeting_takes_over(old, old.series_id, old.occurrence_key, true);
    return old;
  end if;
  for kept in select occurrence_key from meetings where event_id = old.id loop
    select * into stand_in from calendar_events where series_id = old.id and occurrence_key = kept.occurrence_key;
    if found then perform meeting_takes_over(stand_in, old.id, kept.occurrence_key, true);
    else perform meeting_takes_over(old, old.id, kept.occurrence_key, old.repeat_rule is null and kept.occurrence_key = '');
    end if;
  end loop;
  update meetings set event_id = null, unlinked_at = now() where event_id = old.id;
  return old;
end $$;
create trigger meetings_outlive_event before delete on calendar_events for each row execute function meetings_outlive_event();
