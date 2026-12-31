-- Closing an account: a waiting period in which nothing runs, then deletion by the worker. The row goes with the user.

create table account_closures (
  user_id text primary key references users(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'held', 'deleting')),
  requested_at timestamptz not null default now(),
  delete_after timestamptz not null,
  held_reason text,
  started_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index account_closures_due on account_closures(delete_after);

-- The mailboxes stopped for a closure and what to put back when it is cancelled.
create table account_closure_mailboxes (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  user_id text not null references account_closures(user_id) on delete cascade,
  previous_status text not null,
  paused_channels text[] not null default '{}'
);

-- Nothing may start in a mailbox that is being closed. A job that was already past its own check when the closure was
-- asked for stops here, before it calls the mail provider.
create function closing_mailbox_guard() returns trigger language plpgsql as $$
declare
  mailbox text;
begin
  if tg_table_name = 'actions_log' then
    select mail_account_id into mailbox from decisions where id = new.decision_id;
  else
    mailbox := new.mail_account_id;
  end if;
  if exists (select 1 from mail_accounts where id = mailbox and status = 'closing') then
    raise exception 'This mailbox is stopped because its account is being closed';
  end if;
  return new;
end $$;
create trigger actions_log_closing_guard before update of status on actions_log
  for each row when (new.status = 'executing' and old.status is distinct from 'executing') execute function closing_mailbox_guard();
create trigger mailbox_batches_closing_guard before update of status on mailbox_batches
  for each row when (new.status in ('running', 'sending') and old.status is distinct from new.status) execute function closing_mailbox_guard();

-- Nobody can join a mailbox that is about to be deleted.
create function closing_mailbox_refuses_members() returns trigger language plpgsql as $$
begin
  if exists (select 1 from mail_accounts where id = new.mailbox_id and status = 'closing') then
    raise exception 'This mailbox cannot be shared: its account is being closed';
  end if;
  return new;
end $$;
create trigger mailbox_members_closing_guard before insert on mailbox_members for each row execute function closing_mailbox_refuses_members();
