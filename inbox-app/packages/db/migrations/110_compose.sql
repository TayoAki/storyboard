-- Writing mail by hand: the composer, its drafts, and the outbox.

-- How long "Undo send" stays available after pressing Send. 0 sends at once.
create table compose_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  undo_seconds int not null default 10 check (undo_seconds between 0 and 30),
  updated_at timestamptz not null default now()
);

-- One row per open composer (one email being written in one browser tab).
-- It is what makes "at most one new draft per composer" true on the server:
-- the row is locked for every save, and only its first save may create a draft.
create table compose_sessions (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  composer_id text not null,
  draft_id text,                                   -- set once the draft exists in the mailbox
  create_batch_id text,                            -- the one save request allowed to create the draft
  last_batch_id text,                              -- the newest save request
  revision int not null default 0,                 -- the newest revision accepted; an older one is refused
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (mail_account_id, composer_id)
);
create index compose_sessions_draft on compose_sessions(mail_account_id, draft_id);

-- What the outbox shows for a send, and how a "may have been sent" one was settled.
-- Recipients and subject only; never the text of the email.
create table compose_sends (
  send_id text primary key references mailbox_batches(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  draft_id text not null,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  subject text not null default '',
  mode text not null default 'now',                -- now | later | resend
  resend_of text references mailbox_batches(id) on delete set null,   -- resend: the interrupted send it replaces
  -- For a send whose outcome is unknown, what the person told us: sent | not_sent_resend | not_sent_keep
  resolution text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index compose_sends_account on compose_sends(mail_account_id, created_at desc);
-- An interrupted send can be sent again once, and only once.
create unique index compose_sends_one_resend on compose_sends(resend_of) where resend_of is not null;
