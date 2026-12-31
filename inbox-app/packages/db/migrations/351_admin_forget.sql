-- Deleting a mailbox or a person leaves no trace of them in the operator's
-- records either. The line in the log stays: when, what was done, and that it
-- was about somebody who is gone. Everything else about the log stays fixed,
-- and it can still not be deleted from.
create index admin_log_mailbox on admin_log (mailbox_id) where mailbox_id is not null;

create or replace function admin_append_only() returns trigger language plpgsql as $$
begin
  -- An update may only blank, never write: each column stays as it was or becomes the one fixed text.
  if tg_op = 'UPDATE' and tg_table_name = 'admin_log' then
    if new.id = old.id and new.at = old.at and new.action = old.action and new.target_kind is not distinct from old.target_kind
       and (new.operator_id = old.operator_id or new.operator_id = '[deleted]')
       and (new.operator_email = old.operator_email or new.operator_email = '[deleted]')
       and (new.target_id is not distinct from old.target_id or new.target_id = '[deleted]')
       and (new.mailbox_id is not distinct from old.mailbox_id or new.mailbox_id = '[deleted]')
       and (new.reason = old.reason or new.reason = '[deleted]')
       and (new.detail = old.detail or new.detail = '{}')
       -- And only for somebody who is really gone.
       and coalesce(current_setting('app.forgetting', true), '') <> ''
       and not exists (select 1 from users where id = current_setting('app.forgetting', true))
       and not exists (select 1 from mail_accounts where id = current_setting('app.forgetting', true)) then
      return new;
    end if;
  end if;
  raise exception '% can only be added to', tg_table_name;
end $$;

-- After a row of users or mail_accounts is gone: both have an id and an email.
create function admin_forget() returns trigger language plpgsql as $$
declare
  before text := coalesce(current_setting('app.forgetting', true), '');
  address text := lower(old.email);
begin
  perform set_config('app.forgetting', old.id, true);
  update admin_log l set
    operator_id = case when l.operator_id = old.id then '[deleted]' else l.operator_id end,
    operator_email = case when l.operator_id = old.id then '[deleted]' else l.operator_email end,
    target_id = case when l.target_id = old.id then '[deleted]' else l.target_id end,
    mailbox_id = case when l.mailbox_id = old.id then '[deleted]' else l.mailbox_id end,
    -- What an operator typed about them, or typed as them, can say anything.
    reason = '[deleted]', detail = '{}'
  where l.operator_id = old.id or l.target_id = old.id or l.mailbox_id = old.id
     or position(address in lower(l.reason)) > 0 or position(address in lower(l.detail::text)) > 0
     or position(old.id in l.reason) > 0 or position(old.id in l.detail::text) > 0;
  perform set_config('app.forgetting', before, true);
  -- An operator who leaves: what they wrote about the service stays, their name does not.
  if tg_table_name = 'users' then
    update admin_flags set updated_by = '[deleted]' where lower(updated_by) in (address, lower(old.id));
    update admin_announcements set created_by = '[deleted]' where lower(created_by) in (address, lower(old.id));
    update admin_incidents set created_by = '[deleted]' where lower(created_by) in (address, lower(old.id));
    update admin_incident_notes set by_email = '[deleted]' where lower(by_email) in (address, lower(old.id));
    update admin_mailbox_pauses set paused_by = '[deleted]' where lower(paused_by) in (address, lower(old.id));
  end if;
  return null;
end $$;
create trigger users_admin_forget after delete on users for each row execute function admin_forget();
create trigger mail_accounts_admin_forget after delete on mail_accounts for each row execute function admin_forget();
