-- How somebody reads mail (their keys, text size, plain or formatted) is their own, in every mailbox they
-- share. What was kept per mailbox so far becomes its owner's; where one person owns several, the latest.
alter table mail_preferences add column user_id text references users(id) on delete cascade;
update mail_preferences p set user_id = m.user_id from mailbox_members m where m.mailbox_id = p.mail_account_id and m.role = 'owner';
delete from mail_preferences p where p.user_id is null
  or exists (select 1 from mail_preferences q where q.user_id = p.user_id and (q.updated_at, q.mail_account_id) > (p.updated_at, p.mail_account_id));
alter table mail_preferences drop column mail_account_id;
alter table mail_preferences add primary key (user_id);

-- Who set the vacation reply up, or changed it last. It sends in the mailbox's name by itself, so it stops
-- answering when that person may no longer send from the mailbox.
alter table mail_absences add column set_by text references users(id) on delete set null;
