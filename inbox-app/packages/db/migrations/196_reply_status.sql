-- Conversation status: its history, labels in the mailbox, and reminders.

create table reply_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  reply_thread_id text not null references reply_threads(id) on delete cascade,
  -- message_in | message_out | rechecked | user_closed | user_reopened | snoozed | woken | reminded | started
  kind text not null,
  from_state text,
  to_state text not null,
  closed_reason text,
  reason text,                                       -- why, in plain words
  message_id text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index reply_events_thread on reply_events(reply_thread_id, id);
-- What happened before this table existed was not recorded. Say so instead of inventing it.
insert into reply_events (mail_account_id, reply_thread_id, kind, to_state, closed_reason, reason)
  select mail_account_id, id, 'started', state, closed_reason, reason from reply_threads;

create table status_label_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null default false,
  needs_reply_label text not null default 'Needs reply',
  waiting_label text not null default 'Waiting',
  done_label text not null default 'Done',
  cleared_at timestamptz,                            -- when the last "remove all" finished
  updated_at timestamptz not null default now()
);

-- Labels this app put on a message, written before the mailbox is changed.
-- A label that is not in this table was put there by the user and is never removed.
create table status_labels (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  reply_thread_id text not null references reply_threads(id) on delete cascade,
  message_id text not null,
  label text not null,
  state text not null default 'adding',              -- adding | on
  inverse jsonb,                                     -- as returned by the mail provider
  error text,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, message_id, label)
);
create index status_labels_thread on status_labels(reply_thread_id);

create table reminder_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null default false,
  needs_reply_days int not null default 2 check (needs_reply_days between 1 and 60),
  waiting_days int not null default 5 check (waiting_days between 1 and 60),
  channel_id text references notify_channels(id) on delete set null,   -- null: only show them in the lists
  updated_at timestamptz not null default now()
);
