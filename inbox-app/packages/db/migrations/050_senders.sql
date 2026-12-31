-- Who writes to each mailbox, and what the user decided about them.
create table senders (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  email text not null,                               -- lower-cased address
  name text,
  domain text not null,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  message_count int not null default 0,
  -- An https link found in the body of their latest email that had one. Shown to the user; never requested by the app.
  unsubscribe_url text,
  unsubscribe_seen_at timestamptz,
  status text not null default 'new',                -- new | kept | unsubscribed
  status_changed_at timestamptz,
  -- True when future mail is archived by the account's "Unsubscribed senders" rule.
  blocked boolean not null default false,
  blocked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (mail_account_id, email)
);
create index senders_account_volume on senders(mail_account_id, message_count desc);
create index senders_account_domain on senders(mail_account_id, domain);

-- One row per counted email: makes counting idempotent and gives volume over time. No subjects, no bodies.
create table sender_messages (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  sender_id text not null references senders(id) on delete cascade,
  received_at timestamptz not null,
  matched boolean not null default false,            -- a rule matched
  archived boolean not null default false,           -- that rule archived it without asking
  needed_approval boolean not null default false,    -- something waited in the review queue
  primary key (mail_account_id, message_id)
);
create index sender_messages_sender on sender_messages(sender_id, received_at);

-- "Archive existing mail from these senders": one batch per click, undone as a whole.
create table sender_archive_batches (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  label text not null,                               -- "news@brand.test" or "3 senders"
  status text not null default 'queued',             -- queued | running | done | undoing | undone
  total int not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  undone_at timestamptz
);
create index sender_archive_batches_account on sender_archive_batches(mail_account_id, created_at desc);

create table sender_archive_items (
  batch_id text not null references sender_archive_batches(id) on delete cascade,
  message_id text not null,
  sender_id text references senders(id) on delete set null,
  -- pending | working | archived | unchanged (was already archived) | failed | undone
  status text not null default 'pending',
  inverse jsonb,                                     -- how to put it back, as returned by the mail provider
  error text,
  primary key (batch_id, message_id)
);
create index sender_archive_items_status on sender_archive_items(batch_id, status);

-- Start from the mail the app has already handled (everything except what the owner sent).
insert into senders (id, mail_account_id, email, domain, first_seen_at, last_seen_at, message_count)
select 'snd_' || md5(d.mail_account_id || ':' || lower(d.from_email)), d.mail_account_id, lower(d.from_email),
       split_part(lower(d.from_email), '@', 2), min(d.created_at), max(d.created_at), count(*)
from decisions d
where not (d.status = 'skipped' and d.reason = 'Sent by the account owner')
group by d.mail_account_id, lower(d.from_email);

insert into sender_messages (mail_account_id, message_id, sender_id, received_at, matched, archived, needed_approval)
select d.mail_account_id, d.message_id, 'snd_' || md5(d.mail_account_id || ':' || lower(d.from_email)), d.created_at,
       d.rule_name is not null,
       exists (select 1 from actions_log a where a.decision_id = d.id and a.type = 'archive' and a.status in ('pending', 'executing', 'applied', 'undone')),
       exists (select 1 from actions_log a where a.decision_id = d.id and a.status in ('awaiting_approval', 'rejected'))
from decisions d
where not (d.status = 'skipped' and d.reason = 'Sent by the account owner');
