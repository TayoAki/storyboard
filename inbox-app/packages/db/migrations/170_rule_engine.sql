-- Rule engine: several rules per email, delayed actions, richer conditions.

-- Off by default: a matching rule stops the search, as before.
alter table rules add column continue_matching boolean not null default false;

-- Every rule that matched an email, best position first. decisions.rule_id stays the first of them.
create table decision_rules (
  decision_id text not null references decisions(id) on delete cascade,
  position int not null,
  rule_id text references rules(id) on delete set null,
  rule_name text not null,
  source text not null,                             -- static | pattern | model
  reason text not null,
  confidence real,
  primary key (decision_id, position)
);
create index decision_rules_rule on decision_rules(rule_id);
insert into decision_rules (decision_id, position, rule_id, rule_name, source, reason, confidence)
  select id, 0, rule_id, rule_name, coalesce(source, 'static'), reason, confidence from decisions where rule_name is not null;

-- Which rule asked for the action, and when a delayed one is due.
-- New statuses: scheduled (waiting for run_at), cancelled (will not run).
alter table actions_log add column rule_id text references rules(id) on delete set null;
alter table actions_log add column rule_name text;
alter table actions_log add column delay_minutes int not null default 0;
alter table actions_log add column cancel_if text[] not null default '{}';
alter table actions_log add column run_at timestamptz;
update actions_log a set rule_id = d.rule_id, rule_name = d.rule_name from decisions d where d.id = a.decision_id;
create index actions_log_scheduled on actions_log(run_at) where status = 'scheduled';

alter table sandbox_messages add column spam boolean not null default false;

-- What to read for "which rules matched": decision_rules, plus the single rule of any decision written without them.
create view decision_matches as
  select decision_id, position, rule_id, rule_name, source, reason, confidence from decision_rules
  union all
  select d.id, 0, d.rule_id, d.rule_name, coalesce(d.source, 'static'), d.reason, d.confidence from decisions d
  where d.rule_name is not null and not exists (select 1 from decision_rules r where r.decision_id = d.id);
