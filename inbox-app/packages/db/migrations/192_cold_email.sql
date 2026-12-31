-- The cold-email filter. The rule itself is an ordinary row in "rules"; this holds each verdict and the user's corrections.

create table cold_email_checks (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  decision_id text references decisions(id) on delete set null,
  sender_email text not null,
  sender_name text,
  subject text not null,
  verdict text not null check (verdict in ('cold', 'not_cold')),
  -- fixed (a fact settled it) | model | earlier (same answer as an earlier email from them) | user (they marked this sender as cold)
  decided_by text not null,
  code text,                                        -- which fact, when decided_by = fixed
  kind text,                                        -- what the sender wants, when a model said so
  reasons text[] not null default '{}',
  confidence real,
  model text,
  acted boolean not null default false,             -- the filter's rule handled the email (false: another rule came first)
  action_ids text[] not null default '{}',          -- the actions of that rule, for undoing a wrong verdict
  correction text check (correction in ('cold', 'not_cold')),
  corrected_at timestamptz,
  created_at timestamptz not null default now(),
  unique (mail_account_id, message_id)
);
create index cold_email_checks_sender on cold_email_checks(mail_account_id, sender_email, created_at desc);
create index cold_email_checks_recent on cold_email_checks(mail_account_id, created_at desc);

-- Senders the user said are not cold. Never judged again while listed.
create table cold_email_allowed (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,
  source text not null check (source in ('correction', 'added')),
  created_at timestamptz not null default now(),
  unique (mail_account_id, email)
);
