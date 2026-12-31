-- Follow-up sequences: emails the user wrote, with waits between them. A step makes a draft; it sends by
-- itself only when the sequence is allowed to and the lead came from a trusted source.

-- Nobody on this list gets an automatic email from a sequence. Read again in the transaction that claims each send.
create table do_not_contact (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  value text not null,                               -- an address, or a domain (which covers its subdomains)
  kind text not null,                                -- address | domain
  source text not null default 'user',               -- user | bounce | unsubscribe | import
  note text,
  message_id text,                                   -- the email that asked for it
  created_at timestamptz not null default now(),
  unique (mail_account_id, value)
);

create table sequences (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  status text not null default 'paused',             -- active | paused | archived
  auto_send boolean not null default false,          -- off: every step only makes a draft
  daily_cap int not null default 10 check (daily_cap between 1 and 100),   -- sent by itself, in any 24 hours
  send_days int[] not null default '{1,2,3,4,5}',    -- 0 is Sunday, in the account's time zone
  send_from text not null default '09:00',
  send_until text not null default '17:00',
  closing_line text,                                 -- how to say "stop", added under every step
  enroll_rule_id text references rules(id) on delete set null,   -- new leads from this lead rule start by themselves
  -- The person who last wrote it, changed it or switched it on. It sends by itself only while they may send
  -- from this mailbox. No reference to users: somebody who is gone must not turn into "nobody asked".
  responsible_user_id text,
  paused_reason text,                                -- why the app paused it
  version int not null default 1,                    -- goes up with every edit; a step written from an older version is not sent
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index sequences_name on sequences(mail_account_id, lower(name));

create table sequence_steps (
  id text primary key,
  sequence_id text not null references sequences(id) on delete cascade,
  position int not null,
  wait_hours int not null check (wait_hours between 0 and 2160),
  mode text not null default 'draft',                -- draft | send
  subject text not null default '',                  -- empty: a reply in the conversation of the step before
  body text not null
);
create index sequence_steps_sequence on sequence_steps(sequence_id, position);

create table sequence_enrollments (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  sequence_id text not null references sequences(id) on delete cascade,
  contact_id text not null references contacts(id) on delete cascade,
  lead_id text references leads(id) on delete set null,
  started_by text,                                   -- who put them in, checked like the person above. Null: the lead rule did
  email text not null,                               -- fixed when they start; a merge or an edit never redirects it
  -- active   waiting for run_at, or a step is being prepared
  -- drafted  a draft waits for the user; the next wait starts when it is sent
  -- held     something needs the user's answer (a send failed, or may or may not have gone out)
  -- finished | stopped
  status text not null default 'active',
  reason text,                                       -- held, stopped: why, in plain words
  stop_code text,                                    -- reply | bounce | unsubscribe | do_not_contact | wrote | user | closed | merged | archived | draft_gone | step_gone
  next_step_id text,                                 -- the step they are on: due next, or waiting as a draft. Null when it was taken out while they were on it
  position int not null default 1,                   -- that step's place in the sequence as it is now
  anchor_at timestamptz not null default now(),      -- the wait of the next step counts from here
  run_at timestamptz,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index sequence_enrollments_live on sequence_enrollments(sequence_id, contact_id) where status in ('active', 'drafted', 'held');
create index sequence_enrollments_contact on sequence_enrollments(contact_id);
create index sequence_enrollments_account on sequence_enrollments(mail_account_id, status, run_at);
create index sequence_enrollments_lead on sequence_enrollments(lead_id);

-- One row per step and person. The claim (`ready` to `sending`) is one guarded update, so a step is sent at most once.
create table sequence_sends (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  enrollment_id text not null references sequence_enrollments(id) on delete cascade,
  step_id text not null,
  step_number int not null,
  sequence_version int not null,
  mode text not null,                                -- what it was allowed to do: draft | send
  mode_reason text,                                  -- why it only made a draft
  -- saving   the draft is being created in the mailbox
  -- ready    the draft exists; it may be sent once every check passes
  -- drafted  left for the user | sending | sent | sent_by_user | failed | unknown (interrupted mid-send)
  -- dropped  not needed any more | not_sent (the user said it did not go out) | skipped (the user moved on without it)
  status text not null,
  to_email text not null,
  subject text not null,
  body text not null,                                -- the user's own words, filled in
  draft_id text,
  thread_id text,
  message_id text,
  error text,
  job_id text,                                       -- the job working on it: the same job finding it half done means it was interrupted
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index sequence_sends_once on sequence_sends(enrollment_id, step_id) where status not in ('dropped', 'not_sent');
create index sequence_sends_account on sequence_sends(mail_account_id, created_at desc);
create index sequence_sends_message on sequence_sends(mail_account_id, message_id);
create index sequence_sends_thread on sequence_sends(mail_account_id, thread_id);

-- What happened to a person, a lead or a sequence, in plain words, for their timelines.
create table people_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  contact_id text references contacts(id) on delete cascade,
  lead_id text references leads(id) on delete cascade,
  enrollment_id text references sequence_enrollments(id) on delete cascade,
  kind text not null,
  text text not null,
  detail jsonb not null default '{}',
  actor_user_id text references users(id) on delete set null,   -- null: the app
  dedupe_key text,
  at timestamptz not null default now()
);
create unique index people_events_once on people_events(mail_account_id, dedupe_key) where dedupe_key is not null;
create index people_events_contact on people_events(contact_id, at desc);
create index people_events_lead on people_events(lead_id, at desc);
create index people_events_enrollment on people_events(enrollment_id, at);
create index people_events_kind on people_events(mail_account_id, kind, at);

-- An answer must stop a sequence at once. Mail is otherwise looked at after the rules have run, which can wait
-- for an AI model that is slow or down, so while anybody is in a sequence each new email gets a small job of
-- its own that asks no model (apps/worker/src/features/sequences.ts). It is queued with the email, before the rules.
create function sequence_check_new_mail() returns trigger language plpgsql as $$
begin
  if new.message_id is not null and exists (select 1 from sequence_enrollments where mail_account_id = new.mail_account_id and status in ('active', 'drafted', 'held')) then
    insert into jobs (type, key, payload) values ('sequence-answer', 'sequence-answer:' || new.mail_account_id || ':' || new.message_id, jsonb_build_object('accountId', new.mail_account_id, 'messageId', new.message_id))
      on conflict (key) do nothing;
  end if;
  return null;
end $$;
create trigger sequence_check_new_mail after insert on inbound_events for each row execute function sequence_check_new_mail();
