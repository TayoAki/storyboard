-- Noticing what the user does in their own mail program, and learning from it.

-- The sandbox mailbox's own history of changes, as Gmail keeps one. Written by
-- a trigger, so it holds every change whoever made it: the app through its mail
-- provider, or "the user in their own mail program" on the sandbox page.
create table sandbox_history (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  position bigint not null,
  message_id text not null,
  thread_id text not null,
  op text not null,                                  -- add_label | remove_label | archive | unarchive | mark_spam | unmark_spam
  label text,
  at timestamptz not null default clock_timestamp(),
  primary key (mail_account_id, position)
);
-- The newest position handed out and the oldest one still kept. The row is locked by every
-- change, so positions become visible in order: a reader never skips one that commits late.
create table sandbox_history_head (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  newest bigint not null default 0,
  oldest bigint not null default 0
);

create function sandbox_record_change() returns trigger language plpgsql as $$
declare
  ops text[] := '{}';
  names text[] := '{}';
  l text;
  last bigint;
begin
  foreach l in array old.labels loop
    if not l = any(new.labels) then ops := ops || 'remove_label'::text; names := names || l; end if;
  end loop;
  foreach l in array new.labels loop
    if not l = any(old.labels) then ops := ops || 'add_label'::text; names := names || l; end if;
  end loop;
  if old.archived <> new.archived then ops := ops || (case when new.archived then 'archive' else 'unarchive' end)::text; names := array_append(names, null); end if;
  if old.spam <> new.spam then ops := ops || (case when new.spam then 'mark_spam' else 'unmark_spam' end)::text; names := array_append(names, null); end if;
  if cardinality(ops) = 0 then return null; end if;

  insert into sandbox_history_head (mail_account_id, newest, oldest) values (new.mail_account_id, cardinality(ops), 1)
    on conflict (mail_account_id) do update set newest = sandbox_history_head.newest + cardinality(ops), oldest = greatest(sandbox_history_head.oldest, 1)
    returning newest into last;
  insert into sandbox_history (mail_account_id, position, message_id, thread_id, op, label)
    select new.mail_account_id, last - cardinality(ops) + i, new.id, new.thread_id, ops[i], names[i] from generate_subscripts(ops, 1) i;
  -- Like a real provider, only so much is kept.
  if last % 500 < cardinality(ops) and last > 10000 then
    delete from sandbox_history where mail_account_id = new.mail_account_id and position <= last - 10000;
    update sandbox_history_head set oldest = last - 9999 where mail_account_id = new.mail_account_id;
  end if;
  return null;
end $$;
create trigger sandbox_record_change after update on sandbox_messages for each row
  when (old.labels is distinct from new.labels or old.archived <> new.archived or old.spam <> new.spam)
  execute function sandbox_record_change();

-- One row per watched mailbox: how far its history has been read. `position` only moves forward,
-- except when the provider has thrown the old history away and a new start is made (see mailbox_watch_gaps).
create table mailbox_watch (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  enabled boolean not null,                          -- the user starts this; a mailbox without a row is not watched
  auto_learn boolean not null default false,         -- let suggestions apply themselves; off unless the user turns it on
  position text,                                     -- null: not started yet
  started_at timestamptz,                            -- nothing before this was looked at
  checked_at timestamptz,                            -- last successful look
  own_changes int not null default 0,                -- changes recognised as the app's own, and ignored
  error text,                                        -- why the last look failed, if it did
  failing_since timestamptz,
  updated_at timestamptz not null default now()
);

-- Stretches of time that could not be looked at, because the provider no longer had the history.
create table mailbox_watch_gaps (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  from_at timestamptz,
  to_at timestamptz not null default now(),
  from_position text,
  to_position text not null
);
create index mailbox_watch_gaps_account on mailbox_watch_gaps(mail_account_id, to_at desc);

-- One thing the app could learn: a rule (or the cold-email filter, or a category) and one sender.
-- A sender is always one full address, never a domain.
create table learning_items (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,                                -- rule | cold | category
  rule_id text references rules(id) on delete cascade,
  category_id text references sender_categories(id) on delete cascade,
  sender_email text not null,
  exclude boolean not null,                          -- rule, cold: true "never this sender", false "always". category: false
  status text not null default 'open',               -- open | learned | dismissed | undone
  how text,                                          -- learned: user | auto
  pattern_id text,                                   -- rule: the sender pattern that was added
  replaced jsonb,                                    -- what was there before, for the undo
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  undone_at timestamptz
);
create unique index learning_items_one on learning_items(mail_account_id, kind, coalesce(rule_id, ''), coalesce(category_id, ''), sender_email, exclude);
create index learning_items_rule on learning_items(rule_id);

-- Changes seen in the mailbox that the user made, or may have made. Subjects and senders only, never text.
create table mailbox_changes (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  position text not null,
  message_id text not null,
  thread_id text not null,
  op text not null,
  label text,
  made_by text not null,                             -- user | unsure
  note text not null,                                -- why, in plain words
  from_email text,
  subject text,
  item_id text references learning_items(id) on delete set null,
  counts boolean not null default false,             -- true while this is evidence for its item
  reversed_at timestamptz,                           -- the user changed it back; it no longer counts
  changed_at timestamptz,                            -- when the provider says it happened, if it does
  seen_at timestamptz not null default now()
);
create unique index mailbox_changes_once on mailbox_changes(mail_account_id, position, message_id, op, coalesce(label, ''));
create index mailbox_changes_account on mailbox_changes(mail_account_id, id desc);
create index mailbox_changes_item on mailbox_changes(item_id) where counts;
create index mailbox_changes_thread on mailbox_changes(mail_account_id, thread_id);

-- Every label name the status-label feature has ever used in a mailbox. Its own table forgets a
-- label the moment it is taken off, which is exactly when the change shows up in the history.
create table status_label_names (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  label text not null,
  primary key (mail_account_id, label)
);
insert into status_label_names (mail_account_id, label) select distinct mail_account_id, lower(label) from status_labels;
create function remember_status_label() returns trigger language plpgsql as $$
begin
  insert into status_label_names (mail_account_id, label) values (new.mail_account_id, lower(new.label)) on conflict do nothing;
  return null;
end $$;
create trigger remember_status_label after insert on status_labels for each row execute function remember_status_label();

-- Matching a change against the app's own records looks these up by message, by target and by action.
create index if not exists mailbox_batch_items_target on mailbox_batch_items(target_id);
create index if not exists sender_archive_items_message on sender_archive_items(message_id);
create index if not exists jobs_undo_action on jobs((payload->>'actionId')) where type = 'undo-action';
create index if not exists jobs_undo_batch on jobs((payload->>'batchId')) where type in ('mailbox-ops-undo', 'senders-archive-undo');
