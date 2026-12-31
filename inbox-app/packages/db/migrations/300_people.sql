-- People and companies, built from the mail the user really exchanged, from an import, or by hand.

create table people_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  add_from text not null default 'everyone',         -- everyone (who writes by hand) | two_way (only people I have written to) | off
  ignored_domains text[] not null default '{}',      -- no company is made for these
  updated_at timestamptz not null default now()
);

create table companies (
  id text primary key,                               -- co_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  domain text,                                       -- never a public mail service; null for a company known by name only
  about text,
  source text not null default 'manual',             -- mail | manual | import | lead | sample
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index companies_domain on companies(mail_account_id, domain) where domain is not null;
create index companies_account on companies(mail_account_id, lower(name));

create table contacts (
  id text primary key,                               -- ct_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text,
  name_source text not null default 'mail',          -- mail (may still change with their next email) | user
  company_id text references companies(id) on delete set null,
  job_title text,
  phone text,
  source text not null default 'manual',             -- mail | manual | import | lead | sample
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index contacts_account on contacts(mail_account_id, lower(name));
create index contacts_company on contacts(company_id);

-- Every address mail was exchanged with, and whose it is. No contact: known, but not in the address book.
create table people_addresses (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,                               -- lower-cased
  contact_id text references contacts(id) on delete set null,
  is_primary boolean not null default false,
  ignored boolean not null default false,            -- the user deleted this person: mail does not bring them back
  name_seen text,
  first_at timestamptz,
  last_in_at timestamptz,
  last_out_at timestamptz,
  emails_in int not null default 0,
  emails_out int not null default 0,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, email)
);
create index people_addresses_contact on people_addresses(contact_id);

-- One row per email and address. Makes counting idempotent and gives the history. Subjects only, never text.
create table people_messages (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  email text not null,
  direction text not null,                           -- in | out
  thread_id text not null,
  subject text not null,
  at timestamptz not null,
  automatic boolean not null default false,          -- an out-of-office note and the like: not an answer
  primary key (mail_account_id, message_id, email)
);
create index people_messages_email on people_messages(mail_account_id, email, at desc);
create index people_messages_thread on people_messages(mail_account_id, thread_id);

create table people_tags (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  tone text not null default 'neutral',
  created_at timestamptz not null default now()
);
create unique index people_tags_name on people_tags(mail_account_id, lower(name));
create table contact_tags (
  contact_id text not null references contacts(id) on delete cascade,
  tag_id text not null references people_tags(id) on delete cascade,
  primary key (contact_id, tag_id)
);
create index contact_tags_tag on contact_tags(tag_id);

-- The user's own fields.
create table people_fields (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  applies_to text not null,                          -- contact | company | lead
  name text not null,
  type text not null,                                -- text | number | date | choice | yes_no
  options text[] not null default '{}',
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index people_fields_name on people_fields(mail_account_id, applies_to, lower(name));

create table people_imports (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  filename text not null,
  status text not null default 'done',               -- done | undone
  mapping jsonb not null default '{}',
  created int not null default 0,
  updated int not null default 0,
  skipped int not null default 0,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index people_imports_account on people_imports(mail_account_id, created_at desc);
create table people_import_rows (
  import_id text not null references people_imports(id) on delete cascade,
  line int not null,
  email text,
  name text,
  outcome text not null,                             -- created | updated | skipped | undone | kept
  note text,
  contact_id text references contacts(id) on delete set null,
  primary key (import_id, line)
);

create table people_merges (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kept_id text references contacts(id) on delete cascade,
  kept_name text not null,
  gone_name text not null,
  undo jsonb not null,                               -- everything needed to take the two apart again
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index people_merges_account on people_merges(mail_account_id, created_at desc);
-- Pairs the user said are two different people.
create table people_not_same (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  a_id text not null references contacts(id) on delete cascade,
  b_id text not null references contacts(id) on delete cascade,
  primary key (a_id, b_id)
);

create table people_segments (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  filter jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index people_segments_name on people_segments(mail_account_id, lower(name));

-- Reading the existing mailbox, page by page, so the address book does not start empty.
create table people_scans (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  status text not null default 'queued',             -- queued | scanning | done | failed
  cursor text,
  threads int not null default 0,
  emails int not null default 0,
  cap int not null default 1000,
  truncated boolean not null default false,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index people_scans_live on people_scans(mail_account_id) where status in ('queued', 'scanning');
