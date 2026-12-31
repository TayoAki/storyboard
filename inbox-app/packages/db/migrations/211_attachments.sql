-- Attachments: in the sandbox mailbox, on their way to a draft, and the user's file library.
-- Content is kept as base64 text so that the data export carries it as it is.

create table sandbox_attachments (
  message_id text not null references sandbox_messages(id) on delete cascade,
  id text not null,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  place bigserial,
  name text not null,
  type text not null,
  size int not null,
  content text not null,
  primary key (message_id, id)
);
-- The message row lists its attachments (never their content) in its headers, so reading a message needs one row.
create function sandbox_list_attachments() returns trigger language plpgsql as $$
declare
  target text := case when tg_op = 'DELETE' then old.message_id else new.message_id end;
begin
  update sandbox_messages m set headers = coalesce(m.headers, '{}'::jsonb) - 'X-Sandbox-Attachments' || coalesce(
    (select jsonb_build_object('X-Sandbox-Attachments', jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'type', a.type, 'size', a.size) order by a.place)::text)
     from sandbox_attachments a where a.message_id = m.id having count(*) > 0), '{}'::jsonb)
  where m.id = target;
  return null;
end $$;
create trigger sandbox_list_attachments after insert or delete on sandbox_attachments for each row execute function sandbox_list_attachments();

-- Files the user picked in the composer, between the browser and the draft. Removed as soon as they
-- are on the draft (the mailbox keeps them from then on), or when they expire.
create table compose_uploads (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  composer_id text not null,
  name text not null,
  type text not null,
  size int not null check (size > 0),
  content text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index compose_uploads_account on compose_uploads(mail_account_id, composer_id);
create index compose_uploads_expiry on compose_uploads(expires_at);

-- The user's own files, for rules to attach to the drafts they write.
create table library_files (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  type text not null,
  size int not null check (size > 0),
  content text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index library_files_account on library_files(mail_account_id, created_at desc);

-- Which files a rule attaches to the reply it drafts. Chosen by the user, and by nobody else.
create table rule_files (
  rule_id text not null references rules(id) on delete cascade,
  file_id text not null references library_files(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (rule_id, file_id)
);
create index rule_files_file on rule_files(file_id);

-- A request to change which files a draft carries. Its mailbox_batches row has kind 'save_draft', so
-- nothing else saves or sends that draft until it is finished.
create table draft_file_requests (
  batch_id text primary key references mailbox_batches(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  keep jsonb,                                        -- null: all; else [{id, name, size}]
  upload_ids text[] not null default '{}',
  file_ids text[] not null default '{}'
);

-- What became of a rule's files, one row per drafted reply.
create table rule_file_uses (
  action_id text primary key references actions_log(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  rule_id text,
  draft_id text not null,
  file_ids text[] not null,
  file_names text[] not null,
  status text not null default 'queued',             -- queued | attached | skipped | failed
  note text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index rule_file_uses_account on rule_file_uses(mail_account_id, created_at desc);

-- The moment a rule's drafted reply exists, whichever way it came to run (at once, delayed, or approved),
-- the files the user chose for that rule are queued to go on it, in the same transaction.
create function queue_rule_files() returns trigger language plpgsql as $$
declare
  account text;
begin
  select d.mail_account_id into account from decisions d where d.id = new.decision_id;
  insert into rule_file_uses (action_id, mail_account_id, rule_id, draft_id, file_ids, file_names)
    select new.id, account, new.rule_id, new.result->>'draftId', array_agg(f.id order by r.created_at, f.id), array_agg(f.name order by r.created_at, f.id)
    from rule_files r join library_files f on f.id = r.file_id
    where r.rule_id = new.rule_id and r.mail_account_id = account having count(*) > 0
    on conflict do nothing;
  if found then
    insert into jobs (type, key, payload) values ('rule-files', 'rule-files:' || new.id, jsonb_build_object('accountId', account, 'actionId', new.id)) on conflict (key) do nothing;
  end if;
  return null;
end $$;
create trigger queue_rule_files after update of status on actions_log for each row
  when (new.type = 'draft_reply' and new.status = 'applied' and old.status is distinct from 'applied' and new.rule_id is not null and new.result ? 'draftId')
  execute function queue_rule_files();
