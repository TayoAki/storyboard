-- Whether an email was read, and whether it is still in the inbox, next to what is already counted about it.
-- Null: the mail service did not say, or the email was counted before this was kept.
alter table sender_messages add column read boolean, add column put_away boolean;
alter table mail_facts add column read boolean, add column put_away boolean;

-- A run over the mail of some senders can also mark it read instead of archiving it.
alter table sender_archive_batches add column action text not null default 'archive' check (action in ('archive', 'mark_read'));

-- What the runs so far have put away.
update sender_messages m set put_away = true
where exists (
  select 1 from decisions d join actions_log a on a.decision_id = d.id
  where d.mail_account_id = m.mail_account_id and d.message_id = m.message_id and a.type = 'archive' and a.status = 'applied'
) or exists (
  select 1 from sender_archive_items i join sender_archive_batches b on b.id = i.batch_id
  where b.mail_account_id = m.mail_account_id and i.message_id = m.message_id and i.status in ('archived', 'unchanged')
);
