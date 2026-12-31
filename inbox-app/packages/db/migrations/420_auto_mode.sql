-- Auto mode: emails of a rule the AI chose may go out without a person, within limits. Off unless switched on.
alter table account_settings
  add column auto_mode boolean not null default false,
  -- How sure the AI must be of the rule before an email goes out by itself.
  add column auto_mode_confidence real not null default 0.9 check (auto_mode_confidence >= 0.8 and auto_mode_confidence <= 0.99),
  -- The most emails auto mode sends in 24 hours. After that they wait for approval.
  add column auto_mode_daily_cap int not null default 20 check (auto_mode_daily_cap between 1 and 200);

-- True for an email that is allowed only because auto mode is on, so that it can be counted, shown, and held back when it is switched off.
alter table actions_log add column auto_mode boolean not null default false, add column queued_at timestamptz not null default now();
create index actions_log_auto_mode on actions_log (queued_at) where auto_mode;
