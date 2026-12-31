-- History of every rule. Written by triggers, so a change is recorded in the
-- same transaction whichever code made it: the app, the public API, the
-- assistant, the blocked-senders list or a script.
create table rule_versions (
  id bigserial primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  rule_id text not null,                            -- not a foreign key: history outlives a deleted rule
  version int not null,
  change text not null,                             -- existing | created | edited | turned_on | turned_off | moved | deleted | restored
  actor_kind text,                                  -- person | assistant | api; null: the caller did not say
  actor_label text,                                 -- the signed-in person, or the name of the API key
  snapshot jsonb not null,                          -- the rules row after the change (before it, for a deletion)
  place int,                                        -- 1-based place in the list after the change
  previous_place int,                               -- moves only, when known
  restored_version int,                             -- restores only: the version that was brought back
  extras jsonb not null default '{}',               -- deletions only: learned patterns and rule set, so both can come back
  created_at timestamptz not null default clock_timestamp(),
  unique (mail_account_id, rule_id, version)
);
create index rule_versions_deleted on rule_versions(mail_account_id, created_at desc) where change = 'deleted';

create function rule_snapshot(r rules) returns jsonb language sql stable as $$
  select to_jsonb(r) - 'mail_account_id' - 'created_at'
$$;

-- What the caller said about the change, for this transaction only: app.rule_actor = {kind, label},
-- app.rule_restored = a version number, app.rule_moves = {rule id: previous place}.
create function rule_setting(name text) returns text language sql stable as $$
  select nullif(current_setting(name, true), '')
$$;

create function record_rule_version(r rules, change text, previous_place int, extras jsonb) returns void language plpgsql as $$
declare
  actor jsonb := rule_setting('app.rule_actor')::jsonb;
begin
  insert into rule_versions (mail_account_id, rule_id, version, change, actor_kind, actor_label, snapshot, place, previous_place, restored_version, extras)
  values (
    r.mail_account_id, r.id,
    (select coalesce(max(v.version), 0) + 1 from rule_versions v where v.mail_account_id = r.mail_account_id and v.rule_id = r.id),
    change, actor->>'kind', actor->>'label', rule_snapshot(r),
    (select count(*) from rules o where o.mail_account_id = r.mail_account_id and (o.position, o.created_at, o.id) <= (r.position, r.created_at, r.id)),
    previous_place,
    case when change = 'restored' then rule_setting('app.rule_restored')::int end,
    extras
  );
end $$;

create function rules_record_change() returns trigger language plpgsql as $$
declare
  before jsonb;
  after jsonb;
  moves jsonb;
  restoring boolean := rule_setting('app.rule_restored') is not null;
begin
  if tg_op = 'INSERT' then
    perform record_rule_version(new, case when restoring then 'restored' else 'created' end, null, '{}');
    return null;
  end if;

  before := rule_snapshot(old) - 'position';
  after := rule_snapshot(new) - 'position';
  if before = after then
    if old.position = new.position then return null; end if;
    -- Rules are renumbered whenever the list changes. When the caller says which ones really moved, only those are recorded.
    moves := rule_setting('app.rule_moves')::jsonb;
    if moves is null then
      perform record_rule_version(new, 'moved', null, '{}');
    elsif moves ? new.id then
      perform record_rule_version(new, 'moved', (moves->>new.id)::int, '{}');
    end if;
  elsif restoring then
    perform record_rule_version(new, 'restored', null, '{}');
  elsif before - 'enabled' = after - 'enabled' then
    perform record_rule_version(new, case when new.enabled then 'turned_on' else 'turned_off' end, null, '{}');
  else
    perform record_rule_version(new, 'edited', null, '{}');
  end if;
  return null;
end $$;

-- Before, not after: the learned patterns are still there to be kept.
create function rules_record_delete() returns trigger language plpgsql as $$
begin
  -- Nothing to record when the whole account is going, or its history was just erased (see below).
  if rule_setting('app.rule_history_erased') is null and exists (select 1 from mail_accounts where id = old.mail_account_id) then
    perform record_rule_version(old, 'deleted', null, jsonb_build_object('patterns', coalesce(
      (select jsonb_agg(jsonb_build_object('field', p.field, 'value', p.value, 'exclude', p.exclude, 'source', p.source) order by p.created_at)
       from sender_patterns p where p.rule_id = old.id), '[]')));
  end if;
  return old;
end $$;

-- "Delete my data" removes the history and then the rules, in one transaction. Without this the second step would write history again.
create function rule_versions_erased() returns trigger language plpgsql as $$
begin
  perform set_config('app.rule_history_erased', '1', true);
  return null;
end $$;

create trigger rules_history after insert or update on rules for each row execute function rules_record_change();
create trigger rules_history_delete before delete on rules for each row execute function rules_record_delete();
create trigger rule_versions_erased before delete on rule_versions for each statement execute function rule_versions_erased();

-- Rules made before history was kept start from how they are today.
insert into rule_versions (mail_account_id, rule_id, version, change, snapshot, place)
  select r.mail_account_id, r.id, 1, 'existing', rule_snapshot(r),
    row_number() over (partition by r.mail_account_id order by r.position, r.created_at, r.id)
  from rules r;
