-- A suggested pattern the user chose not to add, so it is not offered again.
create table pattern_suggestion_dismissals (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  rule_id text not null references rules(id) on delete cascade,
  field text not null,                              -- from
  value text not null,
  exclude boolean not null,
  created_at timestamptz not null default now(),
  primary key (rule_id, field, value, exclude)
);
