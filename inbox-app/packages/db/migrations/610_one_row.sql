-- Whether the inbox shows newsletters and automatic notices as one row.
alter table mail_preferences add column one_row boolean not null default true;
