-- "Attach files" as a rule action. (Numbered after 211, which makes the file library.)
--
-- rule_files stays what the worker reads when a drafted reply exists. The rule's action
-- {type: "attach_files", params: {files: "file_a, file_b"}} says the same, so the rule builder, the history and a
-- restored rule carry the files too. Triggers keep the two equal, whichever side is changed. A file that is not in
-- this mailbox's own library never gets in, whoever wrote the rule.

create function rule_file_ids(actions jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct trim(x)) filter (where trim(x) <> ''), '{}')
  from jsonb_array_elements(actions) a, regexp_split_to_table(coalesce(a #>> '{params,files}', ''), ',') x where a->>'type' = 'attach_files'
$$;

-- The actions with this list of files: only the mailbox's own, at most five, and only beside a drafted reply.
create function rule_actions_with_files(account text, actions jsonb, wanted text[]) returns jsonb language plpgsql stable as $$
declare
  others jsonb := coalesce((select jsonb_agg(t.a order by t.place) from jsonb_array_elements(actions) with ordinality as t(a, place) where t.a->>'type' <> 'attach_files'), '[]');
  kept text[];
begin
  kept := array(select f.id from library_files f where f.mail_account_id = account and f.id = any(wanted) order by f.created_at, f.id limit 5);
  if cardinality(kept) = 0 or not others @> '[{"type": "draft_reply"}]' then return others; end if;
  return others || jsonb_build_array(jsonb_build_object('type', 'attach_files', 'params', jsonb_build_object('files', array_to_string(kept, ', '))));
end $$;

create function rules_clean_files() returns trigger language plpgsql as $$
begin
  if new.actions @> '[{"type": "attach_files"}]' then new.actions := rule_actions_with_files(new.mail_account_id, new.actions, rule_file_ids(new.actions)); end if;
  return new;
end $$;
create trigger rules_clean_files before insert or update of actions on rules for each row execute function rules_clean_files();

-- The rule was changed: make rule_files follow.
create function rules_sync_files() returns trigger language plpgsql as $$
declare
  wanted text[] := rule_file_ids(new.actions);
begin
  if rule_setting('app.rule_files_sync') is not null then return null; end if;
  perform set_config('app.rule_files_sync', '1', true);
  delete from rule_files where rule_id = new.id and not file_id = any(wanted);
  insert into rule_files (rule_id, file_id, mail_account_id) select new.id, x, new.mail_account_id from unnest(wanted) x on conflict do nothing;
  perform set_config('app.rule_files_sync', '', true);
  return null;
end $$;
create trigger rules_sync_files after insert or update of actions on rules for each row execute function rules_sync_files();

-- The files were changed on the Files screen, or a file was deleted: make the rule follow.
create function rule_files_sync() returns trigger language plpgsql as $$
declare
  rule text := case when tg_op = 'DELETE' then old.rule_id else new.rule_id end;
begin
  if rule_setting('app.rule_files_sync') is not null or rule_setting('app.rule_history_erased') is not null then return null; end if;
  perform set_config('app.rule_files_sync', '1', true);
  update rules r set actions = rule_actions_with_files(r.mail_account_id, r.actions, array(select f.file_id from rule_files f where f.rule_id = r.id)) where r.id = rule;
  perform set_config('app.rule_files_sync', '', true);
  return null;
end $$;

-- Rules that attach files already: say so in the rule.
select set_config('app.rule_reason', 'The files it attaches to drafts became part of the rule', true), set_config('app.rule_files_sync', '1', true);
update rules r set actions = rule_actions_with_files(r.mail_account_id, r.actions, array(select f.file_id from rule_files f where f.rule_id = r.id))
  where exists (select 1 from rule_files f where f.rule_id = r.id);
select set_config('app.rule_reason', '', true), set_config('app.rule_files_sync', '', true);

create trigger rule_files_sync after insert or delete on rule_files for each row execute function rule_files_sync();
