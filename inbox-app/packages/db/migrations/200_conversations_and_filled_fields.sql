-- Rules that know where an email stands in its conversation, and "{{…}}" fields the AI fills in.

-- The defaults are how rules worked before: every email judged on its own, the AI asked each time, no limit on
-- answers. That is what the rules that exist now get. A rule made through the app says what it wants.
alter table rules add column thread_scope text not null default 'every' check (thread_scope in ('every', 'first', 'until_replied'));
alter table rules add column keep_conversation boolean not null default false;
alter table rules add column answer_every_time boolean not null default true;

-- When the email arrived. created_at is when the app looked at it, which for older mail can be any time later.
alter table decisions add column received_at timestamptz;
-- Rules left out because of the conversation: [{ruleId, ruleName, why}], why = not_first | replied | unknown.
alter table decisions add column held_back jsonb;
create index decisions_thread on decisions(mail_account_id, thread_id);

-- source gains "thread": the rule carried on from the email before. origin says how that match was first made.
alter table decision_rules add column origin text;                -- static | pattern | model, for source "thread" only
create or replace view decision_matches as
  select decision_id, position, rule_id, rule_name, source, reason, confidence, origin from decision_rules
  union all
  select d.id, 0, d.rule_id, d.rule_name, coalesce(d.source, 'static'), d.reason, d.confidence, null from decisions d
  where d.rule_name is not null and not exists (select 1 from decision_rules r where r.decision_id = d.id);

-- What the AI wrote into the action's parameters: [{param, kind, template, parts: [{instruction, value}], result, problem, allowed, newName}].
alter table actions_log add column filled jsonb;
create index actions_log_filled on actions_log(rule_id) where filled is not null;

-- Label and folder names the AI brought into a mailbox, to show them and to limit how many it may add in a day.
create table ai_new_names (
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name_key text not null,                          -- the name in lower case
  name text not null,
  kind text not null,                              -- label | folder
  rule_name text not null,
  decision_id text references decisions(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (mail_account_id, name_key)
);
create index ai_new_names_day on ai_new_names(mail_account_id, created_at);

-- Dry runs: which conversation an email is in, so a run that is resumed still knows what it did in it.
alter table lab_results add column thread_id text;
alter table lab_results add column held_back jsonb;

-- Mail sent from the mailbox by an automatic responder is not the user joining the conversation.
alter table decisions add column auto_sent boolean not null default false;
-- Finding out whether a sent email was a rule's doing.
create index actions_log_sent on actions_log((result->>'messageId')) where tier = 2;
