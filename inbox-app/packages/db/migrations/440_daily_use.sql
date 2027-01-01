-- Archiving the open conversation goes on with the next one, unless the person chose otherwise.
alter table mail_preferences alter column after_done set default 'next';
