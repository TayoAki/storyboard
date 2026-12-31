-- Running the service: for the people named in ADMIN_EMAILS, not for customers.
-- What this area may read about a customer is listed once, in
-- packages/db/src/admin/columns.ts. The functions below exist so that text from
-- a job or an error is turned into a fixed word inside the database.

-- ---- the log -----------------------------------------------------------------
-- Every view of one customer and every action. No foreign keys on purpose: it
-- outlives the person, the mailbox and the operator it names. It holds ids, an
-- operator's address and the reason they typed, nothing from a mailbox.
create table admin_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  operator_id text not null,
  operator_email text not null,
  action text not null,
  target_kind text,                                  -- mailbox | person | job | flag | announcement | incident | price
  target_id text,
  mailbox_id text,                                   -- the mailbox it was about, when there is one
  reason text not null check (length(btrim(reason)) between 5 and 500),
  detail jsonb not null default '{}'
);
create index admin_log_target on admin_log (target_kind, target_id, id desc);
create index admin_log_operator on admin_log (operator_id, action, at desc);

create function admin_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% can only be added to', tg_table_name;
end $$;
create trigger admin_log_fixed before update or delete on admin_log for each row execute function admin_append_only();
create trigger admin_log_kept before truncate on admin_log for each statement execute function admin_append_only();

-- ---- workers -----------------------------------------------------------------
-- One row per worker process, written by itself every few seconds.
create table admin_workers (
  id text primary key,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  stopped_at timestamptz,                            -- it said goodbye; without this and not seen: it died
  node_version text,
  settings jsonb not null default '{}',              -- { NAME: true | false }: which settings it has. Never a value.
  migrations text[] not null default '{}'            -- the migration files its copy of the code came with
);

-- ---- feature flags -----------------------------------------------------------
-- The flags themselves are in packages/core/src/flags.ts. No row: the default there.
create table admin_flags (
  key text primary key,
  enabled boolean not null,
  rollout int not null check (rollout between 0 and 100),
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create table admin_flag_targets (
  flag_key text not null,                            -- admin_flags.key; flags.ts deletes both together
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  is_on boolean not null,
  primary key (flag_key, mail_account_id)
);

-- ---- announcements and incidents ----------------------------------------------
create table admin_announcements (
  id text primary key,                               -- made by the form, so pressing twice makes one
  title text not null,
  body text not null,                                -- plain text
  tone text not null check (tone in ('info', 'warn', 'bad')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table admin_incidents (
  id text primary key,
  title text not null,
  severity text not null check (severity in ('minor', 'major')),
  status text not null default 'open' check (status in ('open', 'watching', 'resolved')),
  started_at timestamptz not null,
  resolved_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now()
);
create table admin_incident_notes (
  id text primary key,
  incident_id text not null references admin_incidents(id) on delete cascade,
  body text not null,
  status text not null check (status in ('open', 'watching', 'resolved')), -- where the incident stood after this note
  by_email text not null,
  at timestamptz not null default now()
);
create index admin_incident_notes_incident on admin_incident_notes (incident_id, at);

-- What the service itself pays per million tokens. Customers keep their own prices in model_prices.
create table admin_model_prices (
  model text primary key,
  input_per_million numeric(12, 6) not null check (input_per_million >= 0),
  output_per_million numeric(12, 6) not null check (output_per_million >= 0),
  updated_at timestamptz not null default now()
);

-- ---- jobs: whose, when started, held --------------------------------------------
-- mailbox_id is not named mail_account_id on purpose: export and "delete my data"
-- already find jobs by payload and key, and would list them twice.
alter table jobs add column mailbox_id text;
alter table jobs add column started_at timestamptz;  -- the latest attempt
alter table jobs add column held_run_at timestamptz; -- set while its mailbox is paused: when it was really due

create function admin_job_mailbox(p jsonb) returns text language plpgsql stable as $$
declare found text;
begin
  if p ? 'accountId' then return p->>'accountId'; end if;
  if p ? 'actionId' then select d.mail_account_id into found from actions_log a join decisions d on d.id = a.decision_id where a.id = p->>'actionId'; return found; end if;
  if p ? 'batchId' then
    select mail_account_id into found from sender_archive_batches where id = p->>'batchId';
    if found is null then select mail_account_id into found from mailbox_batches where id = p->>'batchId'; end if;
    return found;
  end if;
  if p ? 'runId' then
    select mail_account_id into found from lab_runs where id = p->>'runId';
    if found is null then select mail_account_id into found from eval_runs where id = p->>'runId'; end if;
    return found;
  end if;
  if p ? 'draftId' then select mail_account_id into found from rule_drafts where id = p->>'draftId'; return found; end if;
  if p ? 'followUpId' then select mail_account_id into found from reply_followups where id = p->>'followUpId'; return found; end if;
  if p ? 'messageId' then select t.mail_account_id into found from assistant_messages m join assistant_threads t on t.id = m.thread_id where m.id = p->>'messageId'; return found; end if;
  return null;
end $$;
update jobs set mailbox_id = admin_job_mailbox(payload);
create index jobs_mailbox on jobs (mailbox_id, status);
create index jobs_finished on jobs (status, finished_at desc);

-- ---- pausing a mailbox -----------------------------------------------------------
-- No foreign key, like mailbox_members: with one, "delete my data" would lift the pause. The trigger on mail_accounts clears it.
create table admin_mailbox_pauses (
  mailbox_id text primary key,
  message text not null,                             -- shown to the customer
  paused_by text not null,
  paused_at timestamptz not null default now()
);

/*
 * Held jobs stay "queued" (so everything that looks for queued work still finds
 * it), with their time moved ahead and the real one kept in held_run_at. Only due
 * work is moved: work planned for later keeps its time and is held when it comes due.
 */
create function admin_hold_due(box text) returns void language sql as $$
  update jobs set held_run_at = coalesce(held_run_at, run_at), run_at = now() + interval '1 hour'
  where id in (select id from jobs where mailbox_id = box and status = 'queued' and run_at <= now() for update skip locked);
$$;

create function admin_job_added() returns trigger language plpgsql as $$
begin
  new.mailbox_id := admin_job_mailbox(new.payload);
  return new;
end $$;
create trigger jobs_mailbox before insert or update of payload on jobs for each row execute function admin_job_added();

/*
 * The check at claim time. The worker claims a job with one update from queued to
 * running; for a paused mailbox that update is refused here and the job is held
 * instead, so nothing for it can start whichever code queued it. "for share"
 * makes a resume at the same moment wait, so a job is never held after its
 * mailbox was resumed.
 */
create function admin_job_claimed() returns trigger language plpgsql as $$
declare box text := coalesce(old.mailbox_id, admin_job_mailbox(old.payload));
begin
  if box is not null then
    perform 1 from admin_mailbox_pauses where mailbox_id = box for share;
    if found then
      if old.mailbox_id is null then
        update jobs set mailbox_id = box, held_run_at = coalesce(held_run_at, run_at), run_at = now() + interval '1 hour' where id = old.id;
      end if;
      perform admin_hold_due(box);
      return null;
    end if;
  end if;
  new.mailbox_id := box;
  new.started_at := now();
  new.held_run_at := null;
  return new;
end $$;
create trigger jobs_claimed before update of status on jobs for each row
  when (old.status = 'queued' and new.status = 'running') execute function admin_job_claimed();

create function admin_pause_started() returns trigger language plpgsql as $$
begin
  perform admin_hold_due(new.mailbox_id);
  return null;
end $$;
create trigger admin_pause_started after insert on admin_mailbox_pauses for each row execute function admin_pause_started();

create function admin_pause_ended() returns trigger language plpgsql as $$
begin
  update jobs set run_at = held_run_at, held_run_at = null where mailbox_id = old.mailbox_id and held_run_at is not null;
  return null;
end $$;
create trigger admin_pause_ended after delete on admin_mailbox_pauses for each row execute function admin_pause_ended();

create function admin_pause_cleanup() returns trigger language plpgsql as $$
begin
  delete from admin_mailbox_pauses where mailbox_id = old.id;
  return null;
end $$;
create trigger mail_accounts_pause_cleanup after delete on mail_accounts for each row execute function admin_pause_cleanup();

-- ---- words instead of text ----------------------------------------------------------
-- An error message can quote an email or an address. This answers one of a fixed list of words, or null for no error.
create function admin_error_class(message text) returns text language sql immutable as $$
  select case
    when message is null or btrim(message) = '' then null
    when message ~* '\m(interrupted|lost while)' then 'interrupted'
    when message ~* 'no handler for' then 'no_handler'
    when message ~* 'not configured|is not set|encryption_key|unknown mail provider' then 'not_configured'
    when message ~* 'budget' then 'ai_budget'
    when message ~* '\m(429)\M|rate.?limit|too many requests|quota' then 'rate_limited'
    when message ~* '\m(401)\M|unauthori[sz]ed|invalid.grant|expired token|token.*(expired|revoked)|not connected|reconnect' then 'sign_in_expired'
    when message ~* '\m(403)\M|forbidden|permission' then 'not_allowed'
    when message ~* 'timed? ?-?out|etimedout|aborted' then 'timed_out'
    when message ~* 'econn|enotfound|eai_again|fetch failed|socket|network|unreachable|could not reach' then 'unreachable'
    when message ~* '\m(500|502|503|504|529)\M|bad gateway|unavailable|overloaded' then 'service_down'
    when message ~* '\m(404)\M|not found|does not exist|no longer' then 'not_found'
    when message ~* 'json|unexpected (token|end)|could not parse|schema' then 'bad_answer'
    when message ~* 'duplicate key|violates|deadlock|relation|syntax error' then 'database'
    else 'other'
  end
$$;

/*
 * May this job be run again from the admin screens? Answers one of:
 *   safe        running it again cannot repeat an email
 *   unknown     an email may already have gone out; only the customer can settle that
 *   finished    what it was for is already settled, so there is nothing to run
 *   not_offered it sends or posts something by itself, or nobody has said it is safe
 * A new kind of job is "not_offered" until a later migration adds it.
 */
create function admin_retry_state(kind text, p jsonb) returns text language plpgsql stable as $$
declare s text; t int;
begin
  if kind = 'process-message' then
    if exists (select 1 from decisions d join actions_log a on a.decision_id = d.id
               where d.mail_account_id = p->>'accountId' and d.message_id = p->>'messageId' and a.tier >= 2 and a.status in ('executing', 'unknown')) then return 'unknown'; end if;
    return 'safe';
  elsif kind in ('execute-action', 'run-scheduled-action') then
    select status, tier into s, t from actions_log where id = p->>'actionId';
    if s in ('pending', 'scheduled') then return 'safe'; end if;       -- never started
    if s = 'executing' and t < 2 then return 'safe'; end if;           -- can be put back, and is repeatable
    if s in ('executing', 'unknown') then return 'unknown'; end if;
    return 'finished';
  elsif kind = 'mailbox-send-draft' then
    select status into s from mailbox_batches where id = p->>'sendId';
    if s = 'queued' then return 'safe'; end if;
    if s in ('sending', 'unknown') then return 'unknown'; end if;
    return 'finished';
  elsif kind in ('undo-action', 'mailbox-ops', 'mailbox-ops-undo', 'mailbox-save-draft', 'mailbox-delete-draft', 'senders-archive', 'senders-archive-undo',
                 'cleanup-scan', 'cleanup-run', 'cleanup-undo', 'categories-run', 'categories-new-senders', 'cold-email-revert', 'mailbox-changes',
                 'status-label-sync', 'status-label-clear', 'reports-pass', 'reports-thread', 'reports-tick', 'draft-scan', 'reply-classify', 'reply-followup-undo', 'notify-tick') then
    return 'safe';
  end if;
  return 'not_offered';
end $$;
