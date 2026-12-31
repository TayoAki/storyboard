-- Email reports: goals, saved reports and what was sent.

create table report_goals (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null check (kind in ('reply_within', 'inbox_below')),
  name text not null,
  -- reply_within: answer within this many minutes, in this share of cases
  target_minutes int,
  target_percent int,
  working_hours boolean not null default false,
  scope text not null default 'everyone' check (scope in ('everyone', 'person', 'company')),
  scope_value text,                                  -- an address or a domain
  -- inbox_below: this many conversations or fewer
  target_count int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'reply_within' and target_minutes > 0 and target_percent between 1 and 100) or (kind = 'inbox_below' and target_count >= 0)),
  check ((scope = 'everyone') = (scope_value is null))
);
create index report_goals_account on report_goals(mail_account_id, created_at);

create table saved_reports (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  period text not null,
  sections text[] not null,
  schedule text not null default 'off' check (schedule in ('off', 'week', 'month')),
  weekday int not null default 1,                    -- 0 is Sunday
  month_day int not null default 1 check (month_day between 1 and 28),
  send_time text not null default '08:00',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index saved_reports_name on saved_reports(mail_account_id, lower(name));

-- One row per email of a report, always to the account's own address. The row is written before the send, so nothing is sent twice.
create table report_sends (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  report_id text references saved_reports(id) on delete set null,
  report_name text not null,
  kind text not null check (kind in ('scheduled', 'manual')),
  day date not null,
  status text not null,                              -- queued | sending | sent | skipped | failed | unknown (interrupted: not sent again)
  recipient text not null,
  subject text,
  body text,
  note text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index report_sends_once_a_day on report_sends(report_id, day) where kind = 'scheduled';
create index report_sends_account on report_sends(mail_account_id, created_at desc);
