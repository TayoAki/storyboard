create table mail_signatures (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index mail_signatures_name on mail_signatures(mail_account_id, lower(name));

-- Which signature a new email, and a reply or forward, starts with. No row, or null: none.
create table mail_signature_defaults (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  new_id text references mail_signatures(id) on delete set null,
  reply_id text references mail_signatures(id) on delete set null
);

-- Names and addresses the user writes as. The address is checked against what the mail service allows, when it is saved here and again when a draft is.
create table mail_identities (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,
  name text not null default '',
  signature_id text references mail_signatures(id) on delete set null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index mail_identities_one on mail_identities(mail_account_id, lower(email), lower(name));
create unique index mail_identities_default on mail_identities(mail_account_id) where is_default;
