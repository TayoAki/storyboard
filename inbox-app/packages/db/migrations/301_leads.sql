-- Leads: a pipeline with the user's own stages.

create table lead_stages (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  kind text not null default 'open',                 -- open | won | lost
  position int not null,
  created_at timestamptz not null default now()
);
create unique index lead_stages_name on lead_stages(mail_account_id, lower(name));

create table lead_lost_reasons (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  position int not null default 0,
  archived boolean not null default false,           -- no longer offered; leads that have it keep it
  created_at timestamptz not null default now()
);
create unique index lead_lost_reasons_name on lead_lost_reasons(mail_account_id, lower(name));

create table leads (
  id text primary key,                               -- ld_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  contact_id text not null references contacts(id) on delete cascade,
  title text not null,
  stage_id text not null references lead_stages(id),
  stage_since timestamptz not null default now(),
  value_cents bigint check (value_cents is null or value_cents >= 0),
  currency text not null default 'USD',
  owner_user_id text references users(id) on delete set null,
  source text not null default 'Added by hand',
  created_by text not null default 'hand',           -- rule | hand | import | log | sample
  source_rule_id text references rules(id) on delete set null,
  source_message_id text,
  -- The address the trusted form tool reported, and proof of how it came in. Only the worker sets these.
  -- A sequence may send by itself to this address only, and only while `trusted` is true.
  trusted boolean not null default false,
  trusted_email text,
  next_step text,
  next_step_on date,
  lost_reason_id text references lead_lost_reasons(id) on delete set null,
  lost_note text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index leads_message on leads(mail_account_id, source_message_id) where source_message_id is not null;
create index leads_account on leads(mail_account_id, stage_id);
create index leads_contact on leads(contact_id);

-- Values of the user's own fields, and notes: about a person, a company or a lead (exactly one).
create table people_field_values (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,   -- so that export and "delete my data" find every value
  field_id text not null references people_fields(id) on delete cascade,
  contact_id text references contacts(id) on delete cascade,
  company_id text references companies(id) on delete cascade,
  lead_id text references leads(id) on delete cascade,
  value text not null,
  check (num_nonnulls(contact_id, company_id, lead_id) = 1)
);
create unique index people_field_values_one on people_field_values(field_id, coalesce(contact_id, company_id, lead_id));

create table people_notes (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  contact_id text references contacts(id) on delete cascade,
  company_id text references companies(id) on delete cascade,
  lead_id text references leads(id) on delete cascade,
  body text not null,
  author_user_id text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(contact_id, company_id, lead_id) = 1)
);
create index people_notes_contact on people_notes(contact_id);
create index people_notes_company on people_notes(company_id);
create index people_notes_lead on people_notes(lead_id);
