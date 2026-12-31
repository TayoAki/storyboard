-- "Was this helpful?" on the public help pages. One counter per article, day and
-- answer. On purpose there is no row per visitor: no person, mailbox, network
-- address or free text is stored, so nothing here belongs to anyone's data.
create table help_votes (
  article text not null check (article ~ '^[a-z0-9-]{1,80}$'),
  day date not null default current_date,
  answer text not null check (answer in ('yes', 'no', 'unanswered', 'unclear', 'wrong')),
  votes int not null default 0 check (votes >= 0),
  primary key (article, day, answer)
);
