-- Talking to the app. One row of settings per person, beside how they read their mail.
alter table mail_preferences add column voice_on boolean not null default true;
-- best: the connected AI service. browser: the browser's own. device: a model on this computer, so that no sound leaves it.
alter table mail_preferences add column voice_engine text not null default 'best' check (voice_engine in ('best', 'browser', 'device'));
-- Say aloud what was done.
alter table mail_preferences add column voice_aloud boolean not null default false;
-- Names and words the person wrote down because they are often misheard.
alter table mail_preferences add column voice_words text[] not null default '{}';

-- What a use of the AI from an open page was for. The sound and the words are never kept, only how long it was.
alter table companion_turns add column kind text not null default 'chat' check (kind in ('chat', 'hear', 'tidy', 'reply', 'rewrite', 'gist'));
alter table companion_turns add column audio_seconds numeric(6, 1) not null default 0;
