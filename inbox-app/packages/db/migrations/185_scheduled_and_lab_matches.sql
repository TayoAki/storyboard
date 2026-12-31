-- Scheduled actions screen (history and calendar read by due time), and every matching rule in a dry run.
create index actions_log_run_at on actions_log (run_at) where run_at is not null;

alter table lab_results add column matches jsonb not null default '[]';  -- [{ruleId, ruleName, source, reason, confidence}], in rule order
update lab_results set matches = jsonb_build_array(jsonb_build_object(
  'ruleId', rule_id, 'ruleName', rule_name, 'source', source, 'reason', reason, 'confidence', confidence)) where matched;
