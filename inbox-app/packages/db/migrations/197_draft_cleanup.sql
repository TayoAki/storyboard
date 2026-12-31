-- Old AI drafts: unsent drafts this app wrote, found and deleted on request or on a schedule.

create table draft_cleanup_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null default false,            -- delete once a day without asking
  days int not null default 14 check (days between 1 and 365),
  last_scan_at timestamptz,
  scan_requested_at timestamptz,
  scan_error text,
  updated_at timestamptz not null default now()
);

create table ai_drafts (
  id text primary key,                               -- ad_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  source text not null,                              -- rule | follow_up
  source_id text not null,                           -- the actions_log or reply_followups row that made it
  draft_id text not null,
  thread_id text not null,
  in_reply_to text,
  to_address text not null,
  subject text not null,
  written_at timestamptz not null,
  -- old (unsent, unchanged, may be deleted) | edited (the user changed it: left alone) | gone (sent or deleted elsewhere)
  -- deleting | deleted | failed
  status text not null,
  note text,
  checked_at timestamptz not null default now(),
  -- Set when the app deletes it. The text is kept until kept_until so it can be put back, then removed.
  kept_body text,
  kept_to text[],
  kept_cc text[],
  kept_until timestamptz,
  deleted_at timestamptz,
  deleted_by text,                                   -- user | schedule
  restore_batch_id text references mailbox_batches(id) on delete set null,
  unique (mail_account_id, draft_id)
);
create index ai_drafts_account on ai_drafts(mail_account_id, status);
