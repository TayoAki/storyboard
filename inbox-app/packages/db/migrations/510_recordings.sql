-- Recording a meeting. The sound itself is never stored: only what was said, when, and on which side of the call.
create table meeting_recordings (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  meeting_id text not null references meetings(id) on delete cascade,
  -- call: microphone and the sound of a call, kept apart. room: one microphone for everybody. file: a recording made elsewhere.
  source text not null check (source in ('call', 'room', 'file')),
  -- recording: pieces still arrive. queued, working: the notes are being written. done: finished, with or without notes.
  status text not null default 'recording' check (status in ('recording', 'queued', 'working', 'done', 'failed')),
  error text,
  started_by text references users(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  -- Newest piece of sound that arrived, to tell a recording under way from one that was cut off.
  heard_at timestamptz not null default now(),
  seconds int not null default 0,
  overview text not null default '',
  questions jsonb not null default '[]',             -- [{text, at}]
  unproven int not null default 0,
  -- Why there are no notes by the AI, when there are none.
  ai_skipped text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  -- Both happen once, however often the notes are written again.
  emailed_at timestamptz,
  drafted_at timestamptz,
  created_at timestamptz not null default now()
);
create index meeting_recordings_account_idx on meeting_recordings (mail_account_id, started_at desc);
create index meeting_recordings_meeting_idx on meeting_recordings (meeting_id);

-- One stretch of talking. A piece sent twice is stored once.
create table meeting_lines (
  recording_id text not null references meeting_recordings(id) on delete cascade,
  track text not null check (track in ('me', 'them', 'room')),
  at_ms int not null check (at_ms >= 0),
  long_ms int not null check (long_ms >= 0),
  text text not null,
  -- Who it was, when a person said so. Empty: what the track tells.
  speaker text not null default '',
  primary key (recording_id, track, at_ms)
);

-- Decisions and action items that came out of a recording, and the moment they were said.
alter table meeting_decisions add column recording_id text references meeting_recordings(id) on delete set null;
alter table meeting_decisions add column at_ms int;
alter table meeting_decisions add column touched boolean not null default false;
alter table meeting_actions add column recording_id text references meeting_recordings(id) on delete set null;
alter table meeting_actions add column at_ms int;
alter table meeting_actions add column touched boolean not null default false;

-- Null: not set up yet. Which calls the app offers to record when they start.
alter table meeting_settings add column record_calls text check (record_calls in ('all', 'outside', 'organised', 'chosen'));
alter table meeting_settings add column record_notes boolean not null default true;
alter table meeting_settings add column record_email boolean not null default false;
alter table meeting_settings add column record_draft boolean not null default true;
-- This one meeting, whatever the setting says. Null: as the setting says.
alter table meetings add column record boolean;

alter table companion_turns drop constraint companion_turns_kind_check;
alter table companion_turns add constraint companion_turns_kind_check check (kind in ('chat', 'hear', 'tidy', 'reply', 'rewrite', 'gist', 'meeting'));
