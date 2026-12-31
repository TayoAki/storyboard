-- Conversations put aside until a time. Taking them out of the inbox and bringing them back are ordinary
-- mailbox batches (mailbox_batches), so they are logged, undoable and known to the learning part.
create table mail_snoozes (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  thread_id text not null,
  -- As shown when it was snoozed, so the list needs no reading of the mailbox.
  subject text not null default '',
  who text not null default '',
  until timestamptz not null,
  -- waiting | returned | gone (the conversation no longer exists)
  status text not null default 'waiting' check (status in ('waiting', 'returned', 'gone')),
  -- time | new_mail | by_hand
  returned_because text check (returned_because in ('time', 'new_mail', 'by_hand')),
  created_at timestamptz not null default now(),
  returned_at timestamptz,
  snooze_batch_id text references mailbox_batches(id) on delete set null,
  return_batch_id text references mailbox_batches(id) on delete set null
);
-- One conversation is put aside once at a time.
create unique index mail_snoozes_waiting on mail_snoozes(mail_account_id, thread_id) where status = 'waiting';
create index mail_snoozes_list on mail_snoozes(mail_account_id, status, until);
create index mail_snoozes_return_batch on mail_snoozes(return_batch_id);
create index mail_snoozes_snooze_batch on mail_snoozes(snooze_batch_id);
