-- Reply tracking: one row per conversation that is, or was, waiting on somebody.
create table reply_threads (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  -- needs_reply | waiting | unclassified | closed
  state text not null,
  -- Why a closed thread closed: answered | done | not_needed | no_reply_expected | conversation_closed
  closed_reason text,
  contact_email text not null,
  contact_name text,
  subject text not null,
  reason text,                                      -- one line: why a reply is (or is not) expected
  urgency text not null default 'normal',           -- low | normal | high
  since timestamptz not null,                       -- when the current wait began
  snoozed_until timestamptz,
  last_message_id text not null,                    -- newest message seen (idempotency)
  last_message_at timestamptz not null,
  last_inbound_message_id text,                     -- newest message from the other person
  last_outbound_message_id text,                    -- newest message from the account owner
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mail_account_id, thread_id)
);
create index reply_threads_open on reply_threads(mail_account_id, state);

create table reply_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  overdue_days int not null default 3,
  never_track text[] not null default '{}',         -- addresses or "@domain" suffixes
  updated_at timestamptz not null default now()
);

-- Follow-up drafts written for "waiting on them" threads. Never sent by the app.
create table reply_followups (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  reply_thread_id text not null references reply_threads(id) on delete cascade,
  -- queued | drafting | drafted | failed | undo_requested | undone | superseded (the user wrote again)
  status text not null default 'queued',
  body text,                                        -- the nudge the app wrote (its own text, not received mail)
  draft_id text,
  inverse jsonb,                                    -- how to delete the draft
  error text,
  model text,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  drafted_at timestamptz,
  undone_at timestamptz
);
create index reply_followups_thread on reply_followups(reply_thread_id);
