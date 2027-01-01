-- Organizations: the companies that use this app ("Company" on the screens; the table companies is about the people one
-- writes to). One owns mailboxes and has people; the plan belongs to it. Which mail somebody may read is still decided by
-- mailbox_members alone: being in a company, or running it, opens no mailbox. Why: packages/db/src/companies.ts.

create table organizations (
  id text primary key,
  name text not null check (length(name) between 1 and 80),
  created_at timestamptz not null default now()
);
create table organization_members (
  organization_id text not null references organizations(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create unique index organization_members_one_owner on organization_members(organization_id) where role = 'owner';
create index organization_members_user on organization_members(user_id, created_at);

-- An invitation to the company itself: the person then connects mailboxes of their own. Sharing a mailbox stays team_invitations.
create table organization_invitations (
  id text primary key,
  organization_id text not null references organizations(id) on delete cascade,
  token_hash text not null unique,                     -- the link itself is shown once and not kept
  role text not null check (role in ('admin', 'member')),
  email text,                                          -- only this address may use it
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by text references users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz
);
create index organization_invitations_company on organization_invitations(organization_id, created_at desc);

-- "anna@northwind.com" starts "Northwind". An address at a mail provider says nothing about a company, so it starts "anna".
create function company_name_for(address text) returns text language sql immutable as $$
  select left(initcap(replace(coalesce(nullif(case
    when split_part(address, '@', 2) ~* '^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|gmx|web|msn)\.' then split_part(address, '@', 1)
    else split_part(split_part(address, '@', 2), '.', 1) end, ''), 'My company'), '-', ' ')), 80)
$$;

-- Everybody who owns a mailbox starts a company with all of theirs; the others who use those mailboxes are in it.
insert into organizations (id, name, created_at)
  select 'co_' || md5('company:' || a.user_id), company_name_for(min(u.email)), min(a.created_at) from mail_accounts a join users u on u.id = a.user_id group by a.user_id;
insert into organization_members (organization_id, user_id, role, created_at)
  select 'co_' || md5('company:' || a.user_id), a.user_id, 'owner', min(a.created_at) from mail_accounts a group by a.user_id;
alter table mail_accounts add column organization_id text references organizations(id);
update mail_accounts set organization_id = 'co_' || md5('company:' || user_id);
alter table mail_accounts alter column organization_id set not null;
create index mail_accounts_company on mail_accounts(organization_id);
insert into organization_members (organization_id, user_id, role, created_at)
  select a.organization_id, m.user_id, 'member', min(m.created_at) from mailbox_members m join mail_accounts a on a.id = m.mailbox_id group by 1, 2 on conflict do nothing;

-- A mailbox always has a company: the one it was made for, else the first one of its owner, else a new one.
create function mailbox_company() returns trigger language plpgsql as $$
begin
  if new.organization_id is null then
    select organization_id into new.organization_id from organization_members where user_id = new.user_id order by created_at, organization_id limit 1;
  end if;
  if new.organization_id is null then
    new.organization_id := 'co_' || gen_random_uuid();
    insert into organizations (id, name) select new.organization_id, company_name_for(email) from users where id = new.user_id;
    insert into organization_members (organization_id, user_id, role) values (new.organization_id, new.user_id, 'owner');
  end if;
  return new;
end $$;
create trigger mail_accounts_company before insert on mail_accounts for each row execute function mailbox_company();

-- Whoever gets a mailbox is in its company.
create function company_joined() returns trigger language plpgsql as $$
begin
  insert into organization_members (organization_id, user_id) select organization_id, new.user_id from mail_accounts where id = new.mailbox_id on conflict do nothing;
  return new;
end $$;
create trigger mailbox_members_company after insert on mailbox_members for each row execute function company_joined();

-- Taken out of the last mailbox they had there, a member is out of the company too. Those who run it stay, and so does
-- somebody whose own mailbox was removed: they can add another one.
create function company_left() returns trigger language plpgsql as $$
begin
  delete from organization_members c using mail_accounts a
   where a.id = old.mailbox_id and c.organization_id = a.organization_id and c.user_id = old.user_id and c.role = 'member'
     and not exists (select 1 from mailbox_members m join mail_accounts b on b.id = m.mailbox_id where m.user_id = old.user_id and b.organization_id = a.organization_id);
  return old;
end $$;
create trigger mailbox_members_company_left after delete on mailbox_members for each row execute function company_left();

-- ---- billing: the plan moves from the mailbox to the company -----------------------------------

drop trigger mail_accounts_billing_gone on mail_accounts;
drop trigger mailbox_members_billing on mailbox_members;
drop trigger mail_accounts_billing_owner on mail_accounts;
drop function billing_mailbox_gone();
drop function billing_member_gone();
drop function billing_owner_changed();
drop function billing_end_for(text, text, text);

alter table billing_customers add column organization_id text references organizations(id) on delete cascade;
update billing_customers c set organization_id = a.organization_id from mail_accounts a where a.id = c.mailbox_id;
alter table billing_customers alter column organization_id set not null, drop column mailbox_id, add unique (organization_id, payer_user_id);
alter table billing_subscriptions add column organization_id text, add column people int not null default 1, add column extra_mailboxes int not null default 0;
update billing_subscriptions s set organization_id = c.organization_id from billing_customers c where c.id = s.customer_id;
alter table billing_subscriptions alter column organization_id set not null, drop column mailbox_id;
create index billing_subscriptions_company on billing_subscriptions(organization_id);
alter table billing_history add column organization_id text references organizations(id) on delete cascade;
update billing_history h set organization_id = a.organization_id from mail_accounts a where a.id = h.mail_account_id;
alter table billing_history alter column organization_id set not null, drop column mail_account_id;
create index billing_history_company on billing_history(organization_id, id desc);
create unique index billing_history_once on billing_history(organization_id, once_key);

-- Nobody goes on paying for a company they left, handed over, or are leaving with their whole account (then: every company).
create function billing_end_for(company text, person text, why text) returns void language plpgsql as $$
begin
  update billing_subscriptions set end_wanted = why, end_wanted_at = now()
   where payer_user_id = person and (company is null or organization_id = company) and end_wanted is null
     and status not in ('canceled', 'incomplete_expired');
  if found then perform billing_wake_worker(); end if;
end $$;

-- Somebody left the company. It never stands without an owner: an admin, else whoever has been in it longest, takes over.
-- With nobody left it goes, and with it (billing_customers_gone) whatever Stripe would still charge.
create function company_member_gone() returns trigger language plpgsql as $$
begin
  perform billing_end_for(old.organization_id, old.user_id, 'left');
  if old.role = 'owner' and exists (select 1 from organizations where id = old.organization_id) then
    update organization_members set role = 'owner' where organization_id = old.organization_id and user_id = (
      select user_id from organization_members where organization_id = old.organization_id order by role = 'admin' desc, created_at, user_id limit 1)
      and not exists (select 1 from organization_members where organization_id = old.organization_id and role = 'owner');
  end if;
  delete from organizations c where c.id = old.organization_id and not exists (select 1 from organization_members where organization_id = c.id) and not exists (select 1 from mail_accounts where organization_id = c.id);
  return old;
end $$;
create trigger organization_members_gone after delete on organization_members for each row execute function company_member_gone();

-- More or fewer people or mailboxes: the worker tells Stripe how many are to be paid for.
create function billing_seats_changed(company text) returns void language sql as $$
  insert into jobs (type, key, payload, max_attempts)
  select 'billing-seats', 'billing-seats:' || company || ':' || txid_current(), jsonb_build_object('companyId', company), 8
   where exists (select 1 from billing_subscriptions where organization_id = company and status not in ('canceled', 'incomplete_expired'))
  on conflict (key) do nothing
$$;
create function billing_people_changed() returns trigger language plpgsql as $$
begin
  perform billing_seats_changed(organization_id) from mail_accounts where id = coalesce(new.mailbox_id, old.mailbox_id);
  return null;
end $$;
create trigger mailbox_members_seats after insert or delete on mailbox_members for each row execute function billing_people_changed();
create function billing_mailboxes_changed() returns trigger language plpgsql as $$
begin
  perform billing_seats_changed(coalesce(new.organization_id, old.organization_id));
  return null;
end $$;
create trigger mail_accounts_seats after insert or delete on mail_accounts for each row execute function billing_mailboxes_changed();

-- However people and mailboxes disappear, in whichever order: a company with neither goes too.
create function company_emptied() returns trigger language plpgsql as $$
begin
  delete from organizations c where c.id = old.organization_id and not exists (select 1 from organization_members where organization_id = c.id) and not exists (select 1 from mail_accounts where organization_id = c.id);
  return null;
end $$;
create trigger mail_accounts_company_emptied after delete on mail_accounts for each row execute function company_emptied();

-- The company a person is looking after in this browser, when it is not the one of the mailbox in use. Choosing a mailbox empties it.
alter table sessions add column selected_organization_id text references organizations(id) on delete set null;
