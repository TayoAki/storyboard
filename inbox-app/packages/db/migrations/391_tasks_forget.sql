-- Tasks keep names as they were, so the history can be read after somebody
-- left. When their account is gone their name goes too, which needs to be
-- known by person: two people can have the same name.
alter table tasks add column was_with_id text references users(id) on delete set null;
alter table task_events add column actor_id text references users(id) on delete set null;
alter table task_events add column about_id text references users(id) on delete set null; -- whose name is in `detail`

create or replace function task_person_lost() returns trigger language plpgsql as $$
declare
  person_name text;
begin
  if tg_op = 'UPDATE' and new.role in ('member', 'admin', 'owner') then return null; end if;
  if not exists (select 1 from mail_accounts where id = old.mailbox_id) then return null; end if;
  -- Null when the account itself is being deleted: then there is no name to keep.
  select coalesce(nullif(trim(name), ''), email) into person_name from users where id = old.user_id;
  with freed as (
    update tasks set assignee_id = null, was_with = coalesce(person_name, 'A former member'), was_with_id = case when person_name is not null then old.user_id end, updated_at = now()
      where mail_account_id = old.mailbox_id and assignee_id = old.user_id and status <> 'done' returning id
  )
  insert into task_events (mail_account_id, task_id, kind, detail, about_id)
    select old.mailbox_id, id, 'left', coalesce(person_name, 'A former member'), case when person_name is not null then old.user_id end from freed;
  update task_templates set assignee_id = null, updated_at = now() where mail_account_id = old.mailbox_id and assignee_id = old.user_id;
  return null;
end $$;

create function task_person_forgotten() returns trigger language plpgsql as $$
begin
  update tasks set was_with = 'A former member', was_with_id = null where was_with_id = old.id;
  update task_events set actor_name = 'A former member', actor_id = null where actor_id = old.id;
  update task_events set detail = 'A former member', about_id = null where about_id = old.id;
  update notifications set content = jsonb_set(content, '{title}', '"Task reminder"')
    where kind = 'reminder' and content->>'title' in ('Task reminder for ' || old.name, 'Task reminder for ' || old.email);
  return old;
end $$;
create trigger users_task_forget before delete on users for each row execute function task_person_forgotten();
