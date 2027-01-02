-- The notetaker: joins a video call as a visible participant, and what was said becomes a recording like any other.
alter table meeting_recordings drop constraint meeting_recordings_source_check;
alter table meeting_recordings add constraint meeting_recordings_source_check check (source in ('call', 'room', 'file', 'bot'));

-- Who records the calls that are offered: a person who presses a button, or the notetaker.
alter table meeting_settings add column record_bot boolean not null default false;
-- Whose notetaker it is: its name in the call, and who “me” is in the notes.
alter table meeting_settings add column record_bot_by text references users(id) on delete set null;

-- One visit to one call. At most one at a time for a meeting.
create table notetaker_visits (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  meeting_id text not null references meetings(id) on delete cascade,
  -- booking: asked for, no answer yet. booked. joining. waiting: in front of the door. in_call. ended: the words are being written down.
  -- done: handed over. missed: it came to nothing. cancelled: called off before it heard anything we kept.
  state text not null default 'booking' check (state in ('booking', 'booked', 'joining', 'waiting', 'in_call', 'ended', 'done', 'missed', 'cancelled')),
  -- The address of the call, which can let people in. Emptied when the visit is over.
  link text not null default '',
  starts_at timestamptz not null,
  join_at timestamptz not null,
  bot_id text,
  transcript_id text,
  why text,
  tries int not null default 0,
  seconds int not null default 0,
  recording_id text references meeting_recordings(id) on delete set null,
  created_at timestamptz not null default now(),
  changed_at timestamptz not null default now()
);
create unique index notetaker_visits_one_idx on notetaker_visits (meeting_id) where state in ('booking', 'booked', 'joining', 'waiting', 'in_call', 'ended');
create index notetaker_visits_account_idx on notetaker_visits (mail_account_id, changed_at desc);

-- A mailbox or a meeting can go while the notetaker is booked or in the call. It must not turn up, or stay, for nobody.
create function notetaker_visit_gone() returns trigger language plpgsql as $$
begin
  insert into jobs (type, key, payload, max_attempts) values ('notetaker-leave', 'notetaker-leave:' || old.bot_id, jsonb_build_object('botId', old.bot_id), 5) on conflict (key) do nothing;
  return null;
end $$;
create trigger notetaker_visit_gone after delete on notetaker_visits for each row
  when (old.bot_id is not null and old.state in ('booking', 'booked', 'joining', 'waiting', 'in_call', 'ended')) execute function notetaker_visit_gone();
