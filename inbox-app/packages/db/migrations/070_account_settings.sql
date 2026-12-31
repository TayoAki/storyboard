-- Per-account preferences. A missing row means "all defaults".
create table account_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  display_name text,
  timezone text not null default 'UTC',
  -- Below this model confidence, even reversible actions wait for approval.
  confidence_threshold real not null default 0.7 check (confidence_threshold >= 0.5 and confidence_threshold <= 0.95),
  -- Null model names mean "use the deployment's model".
  classify_model text,
  draft_model text,
  -- Null means no per-account budget.
  daily_token_budget int check (daily_token_budget is null or daily_token_budget >= 1000),
  updated_at timestamptz not null default now()
);

-- Where the user is in the guided setup, so a reload resumes.
create table onboarding_progress (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  step text not null default 'welcome',             -- welcome | mailbox | rules | sample | done
  sample_message_id text,                           -- the test email sent in the "sample" step
  completed_at timestamptz,
  skipped_at timestamptz,
  updated_at timestamptz not null default now()
);
