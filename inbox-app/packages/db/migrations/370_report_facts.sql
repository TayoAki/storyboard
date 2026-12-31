-- Email reports: one row of facts per message, and what follows from them. Never subjects or text.

-- One row per mailbox that has reports turned on. Without a row nothing is recorded.
create table report_state (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  started_at timestamptz not null default now(),
  -- Every conversation active at or after this has been read, up to caught_up_at. Null: nothing yet.
  complete_since timestamptz,
  complete_all boolean not null default false,       -- the scan reached the oldest mail
  caught_up_at timestamptz not null,                 -- everything that arrived before this is in; later mail is added as it arrives
  use_working_hours boolean not null default false,
  work_days int[] not null default '{1,2,3,4,5}',    -- 0 is Sunday
  work_start text not null default '09:00',
  work_end text not null default '17:00',
  updated_at timestamptz not null default now()
);

create table mail_facts (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  thread_id text not null,
  at timestamptz not null,
  outbound boolean not null,
  -- person | list (newsletters and mailing lists) | automatic (out-of-office, no-reply senders, sent by a rule on its own) | self (a note to oneself)
  kind text not null check (kind in ('person', 'list', 'automatic', 'self')),
  person text not null default '',                   -- received mail: the sender's address, lower-cased
  person_name text,
  domain text not null default '',
  recipients text[] not null default '{}',           -- sent mail: everyone it went to, without the owner
  cc_only boolean not null default false,            -- received mail that names the owner only under Cc
  closing boolean not null default false,            -- a short sign-off that asks for nothing ("thanks, all sorted")
  text_chars int not null default 0,                 -- how long the text was; the text itself is not kept
  files int,                                         -- null: the mail service did not say
  file_bytes bigint,
  file_kinds text[],                                 -- pdf, image, ...; no names
  file_sizes bigint[],                               -- in the order of file_kinds
  primary key (mail_account_id, message_id)
);
create index mail_facts_time on mail_facts(mail_account_id, at) include (outbound, kind, person, thread_id);
create index mail_facts_thread on mail_facts(mail_account_id, thread_id);
create index mail_facts_person on mail_facts(mail_account_id, person, at) where not outbound;
create index mail_facts_domain on mail_facts(mail_account_id, domain, at) where not outbound;
create index mail_facts_recipients on mail_facts using gin (recipients) where outbound;

-- Who had to answer whom: worked out from mail_facts, a conversation at a time, by conversationWaits (packages/core/src/report-waits.ts).
create table mail_waits (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  side text not null check (side in ('you', 'them')),
  opened_id text not null,
  opened_at timestamptz not null,
  person text not null,
  domain text not null,
  reply_id text,
  replied_at timestamptz,                            -- null: not answered
  lapsed boolean not null default false,             -- given up: a new wait began more than 30 days later
  primary key (mail_account_id, side, opened_id)
);
create index mail_waits_answered on mail_waits(mail_account_id, side, replied_at) include (opened_at, person, domain) where replied_at is not null;
create index mail_waits_open on mail_waits(mail_account_id, side, opened_at) where replied_at is null and not lapsed;
create index mail_waits_thread on mail_waits(mail_account_id, thread_id);
create index mail_waits_person on mail_waits(mail_account_id, person, side);

-- One pass over the mailbox: reading back through the past, or catching up with what was missed.
create table report_passes (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null check (kind in ('history', 'update')),
  status text not null default 'queued',             -- queued | running | done | cancelled | failed
  back_to timestamptz,                               -- stop once conversations are older than this; null: go to the end
  cursor text,                                       -- where to carry on after an interruption
  reached timestamptz,                               -- how far back it has got
  conversations int not null default 0,              -- looked at
  added int not null default 0,                      -- messages that were not known before
  unreadable int not null default 0,
  cancel_requested boolean not null default false,
  error text,
  started_at timestamptz not null default now(),     -- mail that arrives later is not this pass's business
  finished_at timestamptz
);
create index report_passes_account on report_passes(mail_account_id, started_at desc);
create unique index report_passes_one_active on report_passes(mail_account_id, kind) where status in ('queued', 'running');

-- Conversations the mailbox would not open. Tried again on every catch-up.
create table report_gaps (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  latest_at timestamptz,
  error text not null,
  tries int not null default 1,
  first_seen_at timestamptz not null default now(),
  tried_at timestamptz not null default now(),
  primary key (mail_account_id, thread_id)
);

-- The size of the inbox, measured once a day. It cannot be worked out for days before measuring began.
create table mail_inbox_days (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  day date not null,                                 -- in the account's time zone
  conversations int not null,
  unread int not null,
  capped boolean not null default false,             -- there were more than were counted
  sample boolean not null default false,             -- made up, by "Fill with sample data"
  measured_at timestamptz not null default now(),
  primary key (mail_account_id, day)
);
