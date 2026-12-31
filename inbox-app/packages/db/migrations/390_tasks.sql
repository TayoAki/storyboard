-- Tasks: things to do, made by hand, by the user's own rule, or from a
-- suggestion the user accepted. A task belongs to the mailbox, never to a person.

create table task_projects (
  id text primary key,                               -- tpr_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  notes text not null default '',
  color int not null default 1 check (color between 1 and 6),
  due_day text check (due_day ~ '^\d{4}-\d{2}-\d{2}$'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index task_projects_name on task_projects (mail_account_id, lower(name));

create table task_templates (
  id text primary key,                               -- ttp_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  title text not null default '',                    -- {subject} and {sender} stand for the email's; empty: the subject
  notes text not null default '',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  project_id text references task_projects(id) on delete set null,
  assignee_id text references users(id) on delete set null,
  due_in_days int check (due_in_days between 0 and 365),
  due_time text check (due_time ~ '^\d{2}:\d{2}$'),
  remind text not null default 'none',
  minutes int check (minutes between 1 and 6000),
  steps text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index task_templates_name on task_templates (mail_account_id, lower(name));

create table tasks (
  id text primary key,                               -- tsk_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  title text not null,
  notes text not null default '',
  status text not null default 'todo' check (status in ('todo', 'doing', 'waiting', 'done')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  project_id text references task_projects(id) on delete set null,
  assignee_id text references users(id) on delete set null,
  was_with text,                                     -- the name of the person it was taken from when they left
  -- When it is due and when it is planned, as dates on the mailbox's own calendar, not instants.
  due_day text check (due_day ~ '^\d{4}-\d{2}-\d{2}$'),
  due_time text check (due_time ~ '^\d{2}:\d{2}$'),
  plan_day text check (plan_day ~ '^\d{4}-\d{2}-\d{2}$'),
  minutes int check (minutes between 1 and 6000),
  -- The reminder: a choice, and the instant it comes to. `reminded_for` is the instant it was last sent for.
  remind text not null default 'none' check (remind in ('none', 'morning', 'at', 'hour', 'day_before', 'custom')),
  remind_day text,
  remind_time text,
  remind_at timestamptz,
  reminded_for timestamptz,
  -- Repeating: every task of a series has the rule, the series' first date, and its own date in the series.
  repeat_rule text,
  repeat_start text,
  repeat_day text,
  repeat_of text unique references tasks(id) on delete set null,   -- one task has at most one successor
  next_made_at timestamptz,
  -- The email it came from, as it was then. The email itself stays in the mailbox.
  message_id text,
  thread_id text,
  email_from text,
  email_subject text,
  quote text,
  source text not null default 'person' check (source in ('person', 'rule', 'suggestion', 'repeat', 'template', 'sample')),
  action_id text unique references actions_log(id) on delete set null,
  rule_name text,
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  touched_at timestamptz,                            -- a person changed it after it was made
  done_at timestamptz,
  done_by text references users(id) on delete set null,
  skipped boolean not null default false,
  archived_at timestamptz,
  check ((status = 'done') = (done_at is not null)),
  check (due_time is null or due_day is not null),
  check (repeat_rule is null or (repeat_start is not null and repeat_day is not null and due_day is not null))
);
-- One email makes one task through rules, however often it is processed.
create unique index tasks_one_per_email on tasks (mail_account_id, message_id) where source = 'rule';
create index tasks_open on tasks (mail_account_id, due_day) where status <> 'done';
create index tasks_done on tasks (mail_account_id, done_at desc) where status = 'done';
create index tasks_project on tasks (project_id) where project_id is not null;
create index tasks_message on tasks (mail_account_id, message_id) where message_id is not null;

create table task_steps (
  id text primary key,                               -- tst_<uuid>
  task_id text not null references tasks(id) on delete cascade,
  position int not null,
  text text not null,
  done boolean not null default false
);
create index task_steps_task on task_steps (task_id, position);

-- What happened to a task, for its own page. Names as they were then.
create table task_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  task_id text not null references tasks(id) on delete cascade,
  kind text not null,
  actor_name text,                                   -- null: the app itself
  detail text,
  at timestamptz not null default now()
);
create index task_events_task on task_events (task_id, id desc);

create table task_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  suggestions boolean not null default false,
  channel_id text references notify_channels(id) on delete set null,
  remind_time text not null default '09:00' check (remind_time ~ '^\d{2}:\d{2}$'),
  updated_at timestamptz not null default now()
);

-- One row per email looked at, so no email is put to the model twice for this, and what it cost.
create table task_checks (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'skipped', 'failed')),
  found int not null default 0,
  dropped int not null default 0,                    -- answers whose quote was not in the email
  why text,
  model text,                                        -- for the list of emails an AI model has read
  email_from text not null default '',
  email_subject text not null default '',
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, message_id)
);
create index task_checks_when on task_checks (mail_account_id, created_at);

create table task_suggestions (
  id text primary key,                               -- tsg_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  message_id text not null,
  thread_id text not null,
  email_from text not null default '',
  email_subject text not null default '',
  position int not null,
  title text not null,
  quote text not null,                               -- words that are in the email; checked before this row is written
  due_day text check (due_day ~ '^\d{4}-\d{2}-\d{2}$'),
  due_words text,
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  task_id text references tasks(id) on delete set null,
  decided_by text references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (mail_account_id, message_id, position)
);
create index task_suggestions_open on task_suggestions (mail_account_id, created_at desc) where status = 'open';

-- ---- someone lost access, or can no longer act -------------------------------
-- Their open tasks go to nobody and stay in the mailbox. In a trigger, so it holds whichever code removed them.
create function task_person_lost() returns trigger language plpgsql as $$
declare
  person_name text;
begin
  if tg_op = 'UPDATE' and new.role in ('member', 'admin', 'owner') then return null; end if;
  if not exists (select 1 from mail_accounts where id = old.mailbox_id) then return null; end if;
  select coalesce(nullif(trim(name), ''), email) into person_name from users where id = old.user_id;
  with freed as (
    update tasks set assignee_id = null, was_with = person_name, updated_at = now()
      where mail_account_id = old.mailbox_id and assignee_id = old.user_id and status <> 'done' returning id
  )
  insert into task_events (mail_account_id, task_id, kind, detail) select old.mailbox_id, id, 'left', person_name from freed;
  update task_templates set assignee_id = null, updated_at = now() where mail_account_id = old.mailbox_id and assignee_id = old.user_id;
  return null;
end $$;
create trigger task_person_lost after delete or update of role on mailbox_members for each row execute function task_person_lost();
