-- Rule history, continued: why a rule changed when the user did not change it
-- directly, and which digests list a rule. (Numbered after 186, which makes the digest tables.)

-- "Category “Suppliers” was renamed to “Vendors”". Set by the caller for its transaction as app.rule_reason.
alter table rule_versions add column reason text;

create or replace function record_rule_version(r rules, change text, previous_place int, extras jsonb) returns void language plpgsql as $$
declare
  actor jsonb := rule_setting('app.rule_actor')::jsonb;
begin
  insert into rule_versions (mail_account_id, rule_id, version, change, actor_kind, actor_label, snapshot, place, previous_place, restored_version, extras, reason)
  values (
    r.mail_account_id, r.id,
    (select coalesce(max(v.version), 0) + 1 from rule_versions v where v.mail_account_id = r.mail_account_id and v.rule_id = r.id),
    change, actor->>'kind', actor->>'label', rule_snapshot(r),
    (select count(*) from rules o where o.mail_account_id = r.mail_account_id and (o.position, o.created_at, o.id) <= (r.position, r.created_at, r.id)),
    previous_place,
    case when change = 'restored' then rule_setting('app.rule_restored')::int end,
    extras, rule_setting('app.rule_reason')
  );
end $$;

-- A digest lists every rule, or the chosen ones in digest_rules. Saving a digest rewrites that list, so what
-- matters is which rules it lists before the transaction and at its end.
create function digest_lists(digest text) returns jsonb language sql stable as $$
  select jsonb_build_object('all', d.rule_scope = 'all', 'rules', coalesce((select jsonb_agg(x.rule_id) from digest_rules x where x.digest_id = d.id), '[]'))
  from digest_definitions d where d.id = digest
$$;

create function digest_before_change() returns trigger language plpgsql as $$
declare
  known jsonb := coalesce(rule_setting('app.digest_before')::jsonb, '{}');
begin
  if not known ? old.id then perform set_config('app.digest_before', (known || jsonb_build_object(old.id, digest_lists(old.id)))::text, true); end if;
  return new;
end $$;

create function digest_after_change() returns trigger language plpgsql as $$
declare
  known jsonb := coalesce(rule_setting('app.digest_before')::jsonb, '{}');
  before jsonb := case when tg_op = 'INSERT' then '{"all": false, "rules": []}' else known->new.id end;
  after jsonb := digest_lists(new.id);
  r rules;
  was boolean;
  is_now boolean;
begin
  -- Deleted again, or a new digest of every rule: nothing was decided about any one rule.
  if after is null or before is null or (tg_op = 'INSERT' and (after->>'all')::boolean) then return null; end if;
  for r in select * from rules where mail_account_id = new.mail_account_id order by position, created_at loop
    was := (before->>'all')::boolean or before->'rules' ? r.id;
    is_now := (after->>'all')::boolean or after->'rules' ? r.id;
    if was <> is_now then
      perform record_rule_version(r, case when is_now then 'digest_added' else 'digest_removed' end, null,
        jsonb_build_object('digest', (select name from digest_definitions where id = new.id)));
    end if;
  end loop;
  perform set_config('app.digest_before', (known || jsonb_build_object(new.id, after))::text, true);
  return null;
end $$;

create trigger digest_rules_before before update on digest_definitions for each row execute function digest_before_change();
-- At the end of the transaction, when digest_rules has been rewritten.
create constraint trigger digest_rules_after after insert or update on digest_definitions
  deferrable initially deferred for each row execute function digest_after_change();

-- Keep a deleted rule's digests as well, so they come back with it.
create or replace function rules_record_delete() returns trigger language plpgsql as $$
begin
  if rule_setting('app.rule_history_erased') is null and exists (select 1 from mail_accounts where id = old.mail_account_id) then
    perform record_rule_version(old, 'deleted', null, jsonb_build_object(
      'patterns', coalesce(
        (select jsonb_agg(jsonb_build_object('field', p.field, 'value', p.value, 'exclude', p.exclude, 'source', p.source) order by p.created_at)
         from sender_patterns p where p.rule_id = old.id), '[]'),
      'setId', (select m.set_id from rule_set_rules m where m.rule_id = old.id),
      'digestIds', coalesce((select jsonb_agg(x.digest_id) from digest_rules x where x.rule_id = old.id), '[]')));
  end if;
  return old;
end $$;
