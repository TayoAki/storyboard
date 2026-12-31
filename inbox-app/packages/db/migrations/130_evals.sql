-- Evaluation harness: runs of the golden dataset against a model, and one row per case.
-- The emails stored here are the invented dataset emails, never a user's mail.
create table eval_runs (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  suite text not null,                              -- one of EVAL_SUITES in packages/db/src/evals.ts
  model text not null,
  sample_limit int,                                 -- null: the whole suite
  threshold real not null default 0.7,              -- confidence threshold policy is judged at
  status text not null default 'estimating',        -- estimating | ready | queued | running | paused | done | failed | cancelled
  error text,
  total int not null default 0,                     -- cases the run covers (known once estimated)
  est_calls int,
  est_tokens_in int,
  est_tokens_out int,
  dataset_version text,
  prompt_fingerprint text,                          -- changes when a prompt of the evaluated steps changes
  metrics jsonb,                                    -- the suite's metrics, written when the run ends (also for a cancelled run, over what finished)
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index eval_runs_account on eval_runs(mail_account_id, created_at desc);

create table eval_case_results (
  run_id text not null references eval_runs(id) on delete cascade,
  case_id text not null,
  position int not null,                            -- the fixed sample order
  category text not null,
  language text not null,
  scored boolean not null,                          -- false: ambiguous, a trap, or could not be evaluated
  passed boolean not null,
  expected text not null,
  actual text not null,
  reason text not null default '',                  -- the model's stated reason, or what explains the result
  flags jsonb not null default '[]',
  confidence real,
  email jsonb not null,                             -- {from, fromName, subject, body, authPass, note, attack}
  result jsonb not null,                            -- the full case result: outcome, calls, flags
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  latency_ms int not null default 0,
  error text,
  created_at timestamptz not null default now(),    -- when the tokens were used: they count toward that day's budget
  primary key (run_id, case_id)
);
create index eval_case_results_order on eval_case_results(run_id, position);
