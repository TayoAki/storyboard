-- Named groups of rules that are turned on and off together, optionally on a schedule.
create table rule_sets (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  -- {from?, to?: "YYYY-MM-DD", weekdays?: [0..6, 0 = Sunday], start?, end?: "HH:MM"}, read in the account's time zone. Null: whenever the set is on.
  schedule jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index rule_sets_name on rule_sets(mail_account_id, lower(name));

-- A rule is in at most one set, so "is it on?" always has one answer.
create table rule_set_rules (
  rule_id text primary key references rules(id) on delete cascade,
  set_id text not null references rule_sets(id) on delete cascade
);
create index rule_set_rules_set on rule_set_rules(set_id);

-- Keep a deleted rule's set as well as its patterns.
create or replace function rules_record_delete() returns trigger language plpgsql as $$
begin
  if rule_setting('app.rule_history_erased') is null and exists (select 1 from mail_accounts where id = old.mail_account_id) then
    perform record_rule_version(old, 'deleted', null, jsonb_build_object(
      'patterns', coalesce(
        (select jsonb_agg(jsonb_build_object('field', p.field, 'value', p.value, 'exclude', p.exclude, 'source', p.source) order by p.created_at)
         from sender_patterns p where p.rule_id = old.id), '[]'),
      'setId', (select m.set_id from rule_set_rules m where m.rule_id = old.id)));
  end if;
  return old;
end $$;
