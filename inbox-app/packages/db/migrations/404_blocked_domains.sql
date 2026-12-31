-- Whole domains whose mail is archived. The list drives one rule the app keeps itself (see blocked-domains.ts).

create table blocked_domains (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  domain text not null,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, domain)
);
