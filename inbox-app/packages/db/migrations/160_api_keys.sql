-- Developer API: keys, per-key rate limiting, idempotency records, a request
-- log, and attribution of review-queue actions to the key that made them.

create table api_keys (
  id text primary key,                               -- key_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  -- The first characters of the key ("ibx_" and a public id). Shown in lists; used to find the row.
  prefix text not null unique,
  -- SHA-256 of the whole key, hex. The key itself is never stored.
  key_hash text not null,
  scopes text[] not null,                            -- read | rules:write | review:write
  rate_limit int not null default 120,               -- requests per minute
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count bigint not null default 0,
  rotated_from text,                                 -- id of the key this one replaced
  created_at timestamptz not null default now()
);
create index api_keys_account on api_keys (mail_account_id, created_at desc);

-- One row per key and minute. The count is the number of requests in that minute.
create table api_rate_windows (
  key_id text not null references api_keys(id) on delete cascade,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key_id, window_start)
);
create index api_rate_windows_old on api_rate_windows (window_start);

-- A write sent with an Idempotency-Key header. `status` is null while the first request is still running.
create table api_idempotency (
  key_id text not null references api_keys(id) on delete cascade,
  idem_key text not null,
  request_hash text not null,                        -- method, path and body
  status int,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (key_id, idem_key)
);
create index api_idempotency_old on api_idempotency (created_at);

-- What each key asked for. No request or response bodies.
create table api_request_log (
  id bigserial primary key,
  key_id text not null references api_keys(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  request_id text not null,
  method text not null,
  path text not null,
  status int not null,
  duration_ms int not null,
  resource text,                                     -- what a write changed, for example "rule:rule_123"
  error_code text,
  created_at timestamptz not null default now()
);
create index api_request_log_key on api_request_log (key_id, id desc);
create index api_request_log_old on api_request_log (created_at);

-- Which key approved, rejected or undid an action. Null: done in the web app.
alter table action_events add column api_key_id text references api_keys(id) on delete set null;
