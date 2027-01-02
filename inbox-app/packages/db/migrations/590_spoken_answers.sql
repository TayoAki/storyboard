-- The assistant's answers can be said aloud by the AI service. Each piece counts toward the day's talking, like a recording does.
alter table companion_turns drop constraint companion_turns_kind_check;
alter table companion_turns add constraint companion_turns_kind_check check (kind in ('chat', 'hear', 'tidy', 'reply', 'rewrite', 'gist', 'meeting', 'say'));
