-- "Send and archive": the conversation to take out of the inbox once the email has really gone.
alter table compose_sends add column archive_thread text;
