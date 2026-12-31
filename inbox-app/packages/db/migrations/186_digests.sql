-- More than one digest per account, and emails that rules send to a digest.
-- `digests` keeps its meaning: one row per digest built. What to build is in digest_definitions.

create table digest_definitions (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  enabled boolean not null default false,
  send_time text not null default '08:00' check (send_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekdays int[] not null default '{0,1,2,3,4,5,6}' check (cardinality(weekdays) between 1 and 7 and weekdays <@ '{0,1,2,3,4,5,6}'::int[]), -- 0 is Sunday
  timezone text not null default 'UTC',
  sections text[] not null default '{items,handled,waiting,failed,leads}',
  send_when_empty boolean not null default false,
  rule_scope text not null default 'all' check (rule_scope in ('all', 'chosen')),  -- chosen: only the rules in digest_rules
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index digest_definitions_name on digest_definitions (mail_account_id, lower(name));

create table digest_rules (
  digest_id text not null references digest_definitions(id) on delete cascade,
  rule_id text not null references rules(id) on delete cascade,
  primary key (digest_id, rule_id)
);
create index digest_rules_rule on digest_rules (rule_id);

-- Today's single digest becomes the first named one, with every setting it had plus the new section.
insert into digest_definitions (id, mail_account_id, name, enabled, send_time, timezone, sections, send_when_empty, updated_at)
  select 'digest_' || mail_account_id, mail_account_id, 'Daily digest', enabled, send_time, timezone, array_prepend('items', sections), send_when_empty, updated_at
  from digest_settings;
-- An account that only ever sent itself a test has history but no saved settings.
insert into digest_definitions (id, mail_account_id, name)
  select distinct 'digest_' || g.mail_account_id, g.mail_account_id, 'Daily digest' from digests g
  where not exists (select 1 from digest_settings s where s.mail_account_id = g.mail_account_id);

alter table digests add column digest_id text references digest_definitions(id) on delete set null;
alter table digests add column digest_name text;
update digests set digest_id = 'digest_' || mail_account_id, digest_name = 'Daily digest';

-- The guarantee, now per digest: never two emails for the same digest and day.
create unique index digests_one_per_digest_day on digests (digest_id, day) where kind = 'daily';
drop index digests_one_daily_per_day;
create index digests_by_definition on digests (digest_id, created_at desc);

-- Jobs already in the queue carry on as the first digest's.
update jobs set key = 'digest:digest_' || (payload->>'accountId') || ':' || (payload->>'day'),
    payload = payload || jsonb_build_object('digestId', 'digest_' || (payload->>'accountId'))
  where type = 'send-digest' and key = 'digest:' || (payload->>'accountId') || ':' || (payload->>'day');
update jobs set payload = (payload - 'digestId') || jsonb_build_object('runId', payload->>'digestId')
  where type = 'send-test-digest' and payload ? 'digestId';

drop table digest_settings;

-- An email a rule sent to the digest. Sender and subject only, like every other record.
create table digest_items (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  action_id text not null unique references actions_log(id) on delete cascade,
  decision_id text not null references decisions(id) on delete cascade,
  message_id text not null,
  rule_id text references rules(id) on delete set null,
  rule_name text not null,
  from_email text not null,
  subject text not null,
  left_inbox boolean not null,                       -- the action takes it out of the inbox, so undo puts it back
  added_at timestamptz not null default now(),
  removed_at timestamptz                             -- undone before any digest was sent
);
create index digest_items_account on digest_items (mail_account_id, added_at) where removed_at is null;

-- Which run reported which item. A failed run does not count, so its items go into the next one.
create table digest_item_runs (
  item_id text not null references digest_items(id) on delete cascade,
  run_id text not null references digests(id) on delete cascade,
  primary key (item_id, run_id)
);
create index digest_item_runs_run on digest_item_runs (run_id);
