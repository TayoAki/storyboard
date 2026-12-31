-- Plans and billing. A plan belongs to a mailbox (and the team that uses it); the person who bought it pays for it.
-- Why, and what happens when either goes: packages/db/src/billing/index.ts. No amounts and no card details are kept here.

-- The Stripe customer of one person for one mailbox. It hangs from the person, not from the mailbox: "delete my data"
-- empties a mailbox but does not end what somebody pays for it. mailbox_id is looked after by the triggers below.
create table billing_customers (
  id text primary key,
  mailbox_id text not null,
  payer_user_id text not null references users(id) on delete cascade,
  stripe_customer_id text not null unique check (left(stripe_customer_id, 4) = 'cus_'),
  open_checkout_id text check (left(open_checkout_id, 3) = 'cs_'),    -- a purchase that was started and may still be finished
  created_at timestamptz not null default now(),
  unique (mailbox_id, payer_user_id)
);

-- What Stripe last said about a subscription. Written only from a fresh read of Stripe (billing/sync.ts).
create table billing_subscriptions (
  stripe_subscription_id text primary key check (left(stripe_subscription_id, 4) = 'sub_'),
  customer_id text not null references billing_customers(id) on delete cascade,
  payer_user_id text not null references users(id) on delete cascade,
  mailbox_id text not null,
  stripe_price_id text,
  plan_name text,                                      -- as it was called when last read, for when it is no longer configured
  status text not null,                                -- Stripe's own word
  period_end timestamptz,
  ends_at timestamptz,                                 -- set when it is going to end, or has
  past_due_since timestamptz,
  created_at timestamptz not null,                     -- at Stripe
  synced_at timestamptz not null default now(),
  -- An ending the app decided on, carried out by the worker until Stripe confirms.
  end_wanted text check (end_wanted in ('handed_over', 'left', 'closing', 'duplicate')),
  end_wanted_at timestamptz
);
create index billing_subscriptions_mailbox on billing_subscriptions(mailbox_id);
create index billing_subscriptions_ending on billing_subscriptions(end_wanted_at) where end_wanted is not null;

-- What happened to a mailbox's plan, for its people to read. Amounts are not repeated here: they are on the invoices at Stripe.
create table billing_history (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  actor_id text references users(id) on delete set null,   -- null: Stripe or the app itself
  kind text not null,
  plan_name text,
  detail jsonb not null default '{}',
  once_key text,                                       -- the same thing seen twice is written once
  created_at timestamptz not null default now()
);
create index billing_history_mailbox on billing_history(mail_account_id, id desc);
create unique index billing_history_once on billing_history(mail_account_id, once_key);

-- Every event Stripe delivered, once. Holds no person and no mailbox: Stripe's own ids and what became of it.
create table billing_events (
  stripe_event_id text primary key,
  type text not null,
  stripe_customer_id text,                             -- emptied when it has been dealt with
  event_created_at timestamptz not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text
);
create index billing_events_received on billing_events(received_at);

-- What still has to be ended at Stripe although the person or the mailbox it was for is gone from here. Only Stripe's id is
-- kept, because without it nobody could stop the charge. The row goes as soon as Stripe confirms.
create table billing_endings (
  stripe_id text primary key check (left(stripe_id, 4) = 'sub_' or left(stripe_id, 3) = 'cs_'),
  created_at timestamptz not null default now(),
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  last_error text
);

create function billing_wake_worker() returns void language sql as $$
  insert into jobs (type, key, payload, max_attempts)
  values ('billing-endings', 'billing-endings:' || txid_current(), '{}', 5) on conflict (key) do nothing
$$;

-- However a record disappears (account closed, mailbox removed, user deleted by hand), what Stripe would go on charging is
-- noted in the same transaction.
create function billing_subscription_gone() returns trigger language plpgsql as $$
begin
  if old.status not in ('canceled', 'incomplete_expired') then
    insert into billing_endings (stripe_id) values (old.stripe_subscription_id) on conflict (stripe_id) do nothing;
    perform billing_wake_worker();
  end if;
  return old;
end $$;
create trigger billing_subscriptions_gone before delete on billing_subscriptions for each row execute function billing_subscription_gone();

create function billing_customer_gone() returns trigger language plpgsql as $$
begin
  if old.open_checkout_id is not null then
    insert into billing_endings (stripe_id) values (old.open_checkout_id) on conflict (stripe_id) do nothing;
    perform billing_wake_worker();
  end if;
  return old;
end $$;
create trigger billing_customers_gone before delete on billing_customers for each row execute function billing_customer_gone();

create function billing_mailbox_gone() returns trigger language plpgsql as $$
begin
  delete from billing_customers where mailbox_id = old.id;
  return old;
end $$;
create trigger mail_accounts_billing_gone before delete on mail_accounts for each row execute function billing_mailbox_gone();

-- Nobody goes on paying for a mailbox they left, handed over, or are leaving with their whole account. The last one is asked
-- for by requestClosure (packages/db/src/account-closure.ts), with a null box: every mailbox.
create function billing_end_for(box text, person text, why text) returns void language plpgsql as $$
begin
  update billing_subscriptions set end_wanted = why, end_wanted_at = now()
   where payer_user_id = person and (box is null or mailbox_id = box) and end_wanted is null
     and status not in ('canceled', 'incomplete_expired');
  if found then perform billing_wake_worker(); end if;
end $$;

create function billing_member_gone() returns trigger language plpgsql as $$
begin
  perform billing_end_for(old.mailbox_id, old.user_id, 'left');
  return old;
end $$;
create trigger mailbox_members_billing after delete on mailbox_members for each row execute function billing_member_gone();

create function billing_owner_changed() returns trigger language plpgsql as $$
begin
  perform billing_end_for(new.id, old.user_id, 'handed_over');
  return new;
end $$;
create trigger mail_accounts_billing_owner after update of user_id on mail_accounts
  for each row when (old.user_id is distinct from new.user_id) execute function billing_owner_changed();
