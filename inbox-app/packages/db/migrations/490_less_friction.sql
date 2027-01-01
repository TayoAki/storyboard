-- Unsubscribing by the app itself, and putting a wrong choice right.

-- What a sender offers besides a page: the one-press request (RFC 8058) and an address to write to (RFC 2369).
alter table senders add column unsubscribe_one_click boolean not null default false;
alter table senders add column unsubscribe_mailto text;
-- Where the app's own attempt is. Null: it did not try. asking: on its way. done: the sender took it. needs_you: a page a person has to finish.
alter table senders add column unsubscribe_state text check (unsubscribe_state in ('asking', 'done', 'needs_you'));
alter table senders add column unsubscribe_note text;
-- Names one attempt, so that an undone one finds nothing to do.
alter table senders add column unsubscribe_run text;

-- A person said the app chose wrong. corrected_from: the names of the rules that had matched.
alter table decisions add column corrected_at timestamptz;
alter table decisions add column corrected_from text;

-- Practice mailboxes: most of their made-up senders take the one-press request, some have only a page.
update senders s set unsubscribe_one_click = true
from mail_accounts a
where a.id = s.mail_account_id and a.provider = 'sandbox' and s.unsubscribe_url is not null and ascii(md5(s.email)) % 4 <> 0;

-- What the person said they do, in the guided setup: it decides which extra categories are offered.
alter table onboarding_progress add column role text;
