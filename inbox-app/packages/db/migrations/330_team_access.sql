-- Roles for people who share a mailbox. The rules themselves (which role may do
-- what) are in packages/core/src/access.ts; the database keeps who has which
-- role, and stops the queued work of someone who no longer has it.

-- Forgetting to say a role must never hand out the mailbox.
alter table mailbox_members alter column role set default 'viewer';
update mailbox_members m set role = 'admin' from mail_accounts a where a.id = m.mailbox_id and a.user_id <> m.user_id and m.role = 'owner';
update mailbox_members set role = 'viewer' where role not in ('owner', 'admin', 'member', 'viewer');
alter table mailbox_members add constraint mailbox_members_role check (role in ('owner', 'admin', 'member', 'viewer'));
-- One owner per mailbox: the person mail_accounts.user_id names.
create unique index mailbox_members_one_owner on mailbox_members (mailbox_id) where role = 'owner';

create table team_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  name text,
  send_by text not null default 'member' check (send_by in ('member', 'admin')),
  rules_by text not null default 'member' check (rules_by in ('member', 'admin')),
  replies_by text not null default 'member' check (replies_by in ('member', 'admin')),
  updated_by text references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table team_invitations (
  id text primary key,                               -- inv_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  token_hash text not null unique,                   -- SHA-256 of the link's secret; the link is shown once
  role text not null check (role in ('admin', 'member', 'viewer')),
  email text,                                        -- only this address may accept; null: whoever holds the link
  note text,
  created_by text references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_by text references users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz
);
create index team_invitations_account on team_invitations (mail_account_id, created_at desc);

-- What the team did, for its own log. Never the text of a comment or an email.
create table team_events (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  actor_id text references users(id) on delete set null,
  actor_name text,                                   -- as it was then; null: the app itself
  kind text not null,
  subject_id text references users(id) on delete set null,
  subject_name text,
  thread_id text,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index team_events_account on team_events (mail_account_id, id desc);
create index team_events_thread on team_events (mail_account_id, thread_id, id desc) where thread_id is not null;

-- Who decided a review item. With two approvers, one row each until both are in.
create table team_approvals (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  action_id text not null references actions_log(id) on delete cascade,
  user_id text references users(id) on delete set null,
  user_name text not null,
  decision text not null check (decision in ('approve', 'reject')),
  final boolean not null,                            -- false: another person still has to approve
  shown_hash text,                                   -- what was approved; an edit afterwards makes it void
  via text not null default 'app',                   -- app | api | telegram
  at timestamptz not null default now(),
  unique (action_id, user_id)
);
create index team_approvals_account on team_approvals (mail_account_id, id desc);

-- Who has to approve what. The first rule that fits an action decides; with none, any member may.
create table team_approval_rules (
  id text primary key,                               -- apr_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  position int not null,
  rule_id text references rules(id) on delete cascade,   -- only actions of this rule; null: of every rule
  covers text not null check (covers in ('sends', 'all')),
  approver_id text references users(id) on delete set null,   -- one person; when they are gone, approver_role decides
  approver_role text not null default 'admin' check (approver_role in ('member', 'admin', 'owner')),
  needed int not null default 1 check (needed in (1, 2)),
  created_at timestamptz not null default now()
);
create index team_approval_rules_account on team_approval_rules (mail_account_id, position);

-- Rules a member cannot switch off, change or delete.
create table team_rule_locks (
  rule_id text primary key references rules(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  locked_by text references users(id) on delete set null,
  reason text,
  at timestamptz not null default now()
);
create index team_rule_locks_account on team_rule_locks (mail_account_id);

-- A key acts for the person who made it. Keys from before belong to the owner.
alter table api_keys add column created_by text references users(id) on delete cascade;
update api_keys k set created_by = a.user_id from mail_accounts a where a.id = k.mail_account_id;
alter table api_keys alter column created_by set not null;
create index api_keys_creator on api_keys (created_by);

-- Who asked for a change, a draft or a send. Not a foreign key: when the person is deleted, "nobody" must not look like "the app itself".
alter table mailbox_batches add column requested_by text;
create index mailbox_batches_waiting on mailbox_batches (mail_account_id, requested_by) where status = 'queued';

-- ---- someone lost access, or can no longer act -------------------------------
-- In a trigger, so it holds for removal, leaving, a change of role and a deleted user, whichever code did it.
create function team_member_lost() returns trigger language plpgsql as $$
declare
  box text := old.mailbox_id;
  person text := old.user_id;
  can_act boolean := tg_op = 'UPDATE' and new.role in ('member', 'admin', 'owner');
  can_manage boolean := tg_op = 'UPDATE' and new.role in ('admin', 'owner');
  gone boolean := tg_op = 'DELETE';
  held record;
  sends int := 0; changes int := 0; approvals int := 0; keys int := 0; chats int := 0; talks int := 0; invites int := 0;
begin
  if tg_op = 'UPDATE' and new.role = old.role then return null; end if;
  -- The whole mailbox is going: nothing to stop, and nothing to write to.
  if not exists (select 1 from mail_accounts where id = box) then return null; end if;

  if not can_act then
    update mailbox_batches set status = 'cancelled', finished_at = now(), error = 'Cancelled: the person who asked for this no longer works in this mailbox.'
      where mail_account_id = box and requested_by = person and kind = 'send_draft' and status = 'queued';
    get diagnostics sends = row_count;
    update mailbox_batch_items i set status = 'failed', error = 'Not done: the person who asked for this no longer works in this mailbox.'
      from mailbox_batches b where b.id = i.batch_id and b.mail_account_id = box and b.requested_by = person and b.kind = 'ops' and b.status = 'queued' and i.status = 'pending';
    update mailbox_batches set status = case when kind = 'ops' then 'done' else 'failed' end, draft_input = null, finished_at = now(),
        error = 'Not done: the person who asked for this no longer works in this mailbox.'
      where mail_account_id = box and requested_by = person and kind <> 'send_draft' and status = 'queued';
    get diagnostics changes = row_count;

    -- What they approved and has not run goes back to the review queue.
    for held in
      select a.id, a.decision_id, a.status from actions_log a join decisions d on d.id = a.decision_id
        join team_approvals t on t.action_id = a.id and t.user_id = person and t.decision = 'approve'
        where d.mail_account_id = box and a.status in ('scheduled', 'pending') for update of a
    loop
      if held.status = 'pending' then
        delete from jobs where key = 'exec:' || held.id and status = 'queued';
        if not found then continue; end if;   -- the worker has it already
      end if;
      update actions_log set status = 'awaiting_approval', run_at = null, policy_reason = coalesce(ask_reason, policy_reason) where id = held.id;
      update decisions set status = 'awaiting_approval' where id = held.decision_id;
      insert into action_events (mail_account_id, decision_id, action_id, kind, actor, detail) values (box, held.decision_id, held.id, 'approval_withdrawn', null, '{}');
      delete from team_approvals where action_id = held.id;
      approvals := approvals + 1;
    end loop;
    -- A first approval that was waiting for a second person no longer counts.
    delete from team_approvals t using actions_log a where a.id = t.action_id and a.status = 'awaiting_approval' and t.user_id = person and t.mail_account_id = box;

    -- Their Telegram chat gets nothing more and its buttons stop working.
    update notify_channels set linked_user_id = null, chat_id = null, chat_label = null, status = case when status = 'active' then 'paused' else status end,
        paused_by = 'user', paused_reason = 'The person whose chat this was no longer works in this mailbox. Link another chat.', updated_at = now()
      where mail_account_id = box and linked_user_id = person and gone;
    get diagnostics chats = row_count;
    update notify_channels set link_secret_hash = null, link_code_expires_at = null, link_code_user_id = null where mail_account_id = box and link_code_user_id = person;
    delete from team_presence where mail_account_id = box and user_id = person;
    update team_conversations set assignee_id = null, updated_at = now() where mail_account_id = box and assignee_id = person;
    get diagnostics talks = row_count;
  end if;
  if gone then
    -- For good: joining again later does not bring old keys back.
    update api_keys set revoked_at = now() where mail_account_id = box and created_by = person and revoked_at is null;
    get diagnostics keys = row_count;
  end if;
  if not can_manage then
    update team_invitations set revoked_at = now() where mail_account_id = box and created_by = person and accepted_at is null and revoked_at is null;
    get diagnostics invites = row_count;
  end if;
  if sends + changes + approvals + keys + chats + talks + invites > 0 then
    insert into team_events (mail_account_id, kind, subject_id, subject_name, detail)
      select box, 'work_stopped', (select id from users where id = person), (select coalesce(nullif(trim(name), ''), email) from users where id = person),
        jsonb_build_object('sends', sends, 'changes', changes, 'approvals', approvals, 'keys', keys, 'chats', chats, 'conversations', talks, 'invitations', invites);
  end if;
  return null;
end $$;
create trigger mailbox_members_lost after delete or update of role on mailbox_members for each row execute function team_member_lost();

-- A deleted user leaves their teams first, while the rows that say what was theirs still name them:
-- the foreign keys would clear those names before the trigger above could look for them.
create function team_user_deleted() returns trigger language plpgsql as $$
begin
  delete from mailbox_members where user_id = old.id and role <> 'owner';
  return old;
end $$;
create trigger users_leave_teams before delete on users for each row execute function team_user_deleted();

-- ---- locked rules -------------------------------------------------------------
-- app.team_role is set for a transaction by asRuleActor() from the role of the person changing rules.
create function team_rule_guard() returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() > 1                                                   -- the account or its data is being removed
     or rule_setting('app.team_role') in ('owner', 'admin')
     or rule_setting('app.rule_reason') is not null                           -- a renamed or merged category, carried through
     or not exists (select 1 from team_rule_locks where rule_id = old.id)
     or (tg_op = 'UPDATE' and to_jsonb(new) - 'position' = to_jsonb(old) - 'position') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'The rule “%” is locked by an admin.', old.name using errcode = 'IBL01';
end $$;
create trigger rules_team_lock before update or delete on rules for each row execute function team_rule_guard();

-- A rule set can be switched off as a whole, so a locked rule is never in one.
create function team_rule_set_guard() returns trigger language plpgsql as $$
begin
  if exists (select 1 from team_rule_locks where rule_id = new.rule_id) then
    raise exception 'A locked rule cannot be put in a rule set, because a set can be switched off.' using errcode = 'IBL01';
  end if;
  return new;
end $$;
create trigger rule_set_rules_team_lock before insert or update on rule_set_rules for each row execute function team_rule_set_guard();
