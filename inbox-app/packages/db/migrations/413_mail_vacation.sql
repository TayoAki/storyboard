create table mail_absences (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  starts_at timestamptz not null,
  -- Null: until the user turns it off.
  ends_at timestamptz,
  body text not null,
  -- known: only people the user has written to before. everyone.
  audience text not null default 'known' check (audience in ('known', 'everyone')),
  daily_cap int not null default 50 check (daily_cap between 1 and 200),
  created_at timestamptz not null default now(),
  -- Set when the user turned it off before its end.
  stopped_at timestamptz,
  check (ends_at is null or ends_at > starts_at)
);
create index mail_absences_account on mail_absences(mail_account_id, starts_at desc);

-- One row per person per absence who got a reply. The primary key is what makes it once: the row is
-- written in the same transaction that records the reply as an action, before anything is sent.
create table mail_absence_replies (
  absence_id text not null references mail_absences(id) on delete cascade,
  email text not null,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  subject text not null default '',
  action_id text not null,
  created_at timestamptz not null default now(),
  primary key (absence_id, email)
);
create index mail_absence_replies_day on mail_absence_replies(mail_account_id, created_at);

-- Emails that got no reply, and why. Kept so the user can see that nobody was forgotten by mistake.
create table mail_absence_skips (
  absence_id text not null references mail_absences(id) on delete cascade,
  message_id text not null,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,
  subject text not null default '',
  reason text not null,
  created_at timestamptz not null default now(),
  primary key (absence_id, message_id)
);
create index mail_absence_skips_list on mail_absence_skips(absence_id, created_at desc);
