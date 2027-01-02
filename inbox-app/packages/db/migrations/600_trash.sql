-- The sandbox mailbox's trash. Only a person puts something there, and nothing here empties it.
-- Like Gmail's, it is left out of the mailbox's history: deleting is not archiving (see changesInRecord).
alter table sandbox_messages add column trashed boolean not null default false;

-- The list leaves out the trash, so it has to be in the index the list is read from.
drop index sandbox_messages_page;
create index sandbox_messages_page on sandbox_messages(mail_account_id, thread_id, created_at desc) include (kind, archived, starred, is_read, spam, trashed);
