-- The HTML version of an email in the sandbox mailbox, as it was sent. Never shown as it is: see packages/core/src/email-html.ts.
create table sandbox_html (
  message_id text primary key references sandbox_messages(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  html text not null
);
create index sandbox_html_account on sandbox_html(mail_account_id);

-- Everything the list of conversations needs to pick a page, without the text of the emails.
create index sandbox_messages_page on sandbox_messages(mail_account_id, thread_id, created_at desc) include (kind, archived, starred, is_read, spam);
