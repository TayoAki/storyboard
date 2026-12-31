-- Inbox cleanup: saved criteria, previews (scans), runs and their batches.
-- A cleanup never deletes mail. Its changes are made through mailbox_batches, which is also how they are undone.

create table cleanup_presets (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  criteria jsonb not null,                           -- CleanupCriteria (packages/core/src/cleanup.ts)
  action jsonb not null,                             -- CleanupAction
  schedule text not null default 'off',              -- off | weekly | monthly
  schedule_cap int not null default 500,             -- most conversations one scheduled run changes
  baseline_count int,                                -- what the last accepted run found; the growth guard compares with this
  paused_at timestamptz,                             -- set when the growth guard held a run; cleared by the user
  paused_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (mail_account_id, name)
);

-- A preview: one read-only pass over the mailbox.
create table cleanup_scans (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  preset_id text references cleanup_presets(id) on delete set null,
  criteria jsonb not null,
  action jsonb,                                      -- what the person meant to do with the result, so the screen can be reopened as it was
  status text not null default 'queued',             -- queued | scanning | done | cancelled | failed
  scan_cap int not null,                             -- most conversations this scan looks at
  scanned int not null default 0,
  matched int not null default 0,
  unreadable int not null default 0,                 -- conversations the mailbox would not open, so nobody knows whether they match
  truncated boolean not null default false,          -- stopped at scan_cap with more mail left unseen
  cursor text,                                       -- where to continue after an interruption
  cancel_requested boolean not null default false,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index cleanup_scans_account on cleanup_scans(mail_account_id, created_at desc);

create table cleanup_scan_matches (
  scan_id text not null references cleanup_scans(id) on delete cascade,
  thread_id text not null,
  sender text not null,                              -- address of the newest received message
  sender_name text,
  subject text not null,
  snippet text not null default '',
  last_activity_at timestamptz not null,
  message_count int not null default 1,
  unread boolean not null default false,
  in_inbox boolean not null default true,
  primary key (scan_id, thread_id)
);
create index cleanup_scan_matches_age on cleanup_scan_matches(scan_id, last_activity_at);

create table cleanup_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  scan_id text references cleanup_scans(id) on delete set null,
  preset_id text references cleanup_presets(id) on delete set null,
  preset_name text,
  trigger text not null default 'manual',            -- manual | scheduled
  period text,                                       -- scheduled only: "2026-W07" or "2026-02"
  job_id bigint,                                     -- scheduled only: the job preparing this run
  criteria jsonb not null,
  action jsonb not null,
  -- preparing (scheduled, scanning) | queued | running | paused | done | cancelled | held (growth guard) | undoing | undone | failed
  status text not null default 'queued',
  previewed int not null default 0,                  -- conversations the preview matched
  total int not null default 0,                      -- conversations this run set out to change (previewed, up to the cap)
  pause_requested boolean not null default false,
  cancel_requested boolean not null default false,
  note text,
  undo_note text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  undone_at timestamptz
);
create index cleanup_runs_account on cleanup_runs(mail_account_id, created_at desc);
-- A preset runs at most once per period, whatever the queue does.
create unique index cleanup_runs_once_per_period on cleanup_runs(preset_id, period) where period is not null;
-- A preview is used by at most one run.
create unique index cleanup_runs_one_per_scan on cleanup_runs(scan_id) where scan_id is not null;

create table cleanup_run_items (
  run_id text not null references cleanup_runs(id) on delete cascade,
  position int not null,
  thread_id text not null,
  sender text not null default '',
  subject text not null default '',
  chunk int,                                         -- the batch (cleanup_run_batches.seq) it was sent in
  first_op int,                                      -- its changes within that batch: positions first_op to first_op + op_count - 1
  op_count int not null default 0,
  changed boolean not null default false,            -- something in it was really changed, so there is something to put back
  -- pending | sent (in a batch that is still running) | done | unchanged | skipped (no longer matches) | failed | not_run (cancelled first) | undone | undo_failed
  status text not null default 'pending',
  detail text,                                       -- why it was skipped, or the error
  primary key (run_id, position)
);
create index cleanup_run_items_status on cleanup_run_items(run_id, status);

create table cleanup_run_batches (
  run_id text not null references cleanup_runs(id) on delete cascade,
  seq int not null,
  batch_id text not null,                            -- mailbox_batches.id; the two rows are made in one transaction
  undo_state text,                                   -- null | requested | undone | failed
  primary key (run_id, seq)
);
