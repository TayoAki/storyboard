-- Outgoing webhooks: tell the user's own programs what happened. Payloads hold ids and states, never anything written in an email.

create table webhooks (
  id text primary key,                               -- wh_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  name text not null,
  url text not null,
  events text[] not null,
  status text not null default 'active',             -- active | paused
  paused_by text,                                    -- user | failures
  paused_reason text,
  secret_enc text not null,                          -- the signing key
  secret_hint text not null,
  -- After a change of key, the earlier one signs as well until this time, so nothing is lost while the other side is updated.
  old_secret_enc text,
  old_secret_until timestamptz,
  failures int not null default 0,                   -- failed tries in a row
  last_ok_at timestamptz,
  sample boolean not null default false,             -- made-up data for looking at the screens: never called
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index webhooks_account on webhooks(mail_account_id, created_at);

create table webhook_deliveries (
  id text primary key,                               -- whd_<uuid>; also the webhook-id header, the same for every try
  webhook_id text not null references webhooks(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  event text not null,
  payload jsonb not null,
  status text not null default 'queued',             -- queued | sending | delivered | failed | cancelled
  attempts int not null default 0,
  next_try_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index webhook_deliveries_webhook on webhook_deliveries(webhook_id, created_at desc);
create index webhook_deliveries_open on webhook_deliveries(webhook_id) where status in ('queued', 'sending');

create table webhook_attempts (
  id bigserial primary key,
  delivery_id text not null references webhook_deliveries(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  number int not null,
  http_status int,
  error text,                                        -- null: it was accepted
  answer text,                                       -- the first characters of the answer, untrusted
  duration_ms int not null,
  created_at timestamptz not null default now()
);
create index webhook_attempts_delivery on webhook_attempts(delivery_id, id);

/*
 * Note an event for every webhook that asked for it, with the job that sends
 * it, in the transaction that made the change: nothing is told that did not
 * happen, and nothing is lost when the server stops. At most 500 wait for one
 * webhook; beyond that new events are not kept.
 */
create function webhook_note(account text, event_name text, facts jsonb) returns void language plpgsql as $$
begin
  if not exists (select 1 from webhooks w where w.mail_account_id = account and event_name = any(w.events) and not w.sample) then
    return;
  end if;
  with made as (
    insert into webhook_deliveries (id, webhook_id, mail_account_id, event, payload)
      select 'whd_' || gen_random_uuid(), w.id, account, event_name, jsonb_build_object('type', event_name, 'timestamp', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'data', facts)
      from webhooks w
      where w.mail_account_id = account and event_name = any(w.events) and not w.sample
        and (select count(*) from webhook_deliveries d where d.webhook_id = w.id and d.status in ('queued', 'sending')) < 500
    returning id, webhook_id
  )
  insert into jobs (type, key, payload, max_attempts)
    select 'webhook-deliver', 'webhook:' || made.id || ':1', jsonb_build_object('accountId', account, 'deliveryId', made.id), 5
    from made join webhooks w on w.id = made.webhook_id where w.status = 'active'
    on conflict (key) do nothing;
end $$;

create function webhook_on_decision() returns trigger language plpgsql as $$
begin
  perform webhook_note(new.mail_account_id, 'email.matched', jsonb_build_object('decisionId', new.id, 'messageId', new.message_id, 'ruleId', new.rule_id, 'ruleName', new.rule_name, 'matchedBy', new.source));
  return null;
end $$;
create trigger webhook_decision_insert after insert on decisions for each row when (new.rule_name is not null) execute function webhook_on_decision();
create trigger webhook_decision_update after update of rule_name on decisions for each row when (old.rule_name is null and new.rule_name is not null) execute function webhook_on_decision();

create function webhook_on_action() returns trigger language plpgsql as $$
declare
  event_name text;
  account text;
begin
  event_name := case
    when new.status = 'awaiting_approval' then 'action.waiting'
    when tg_op = 'UPDATE' and old.status = 'awaiting_approval' and new.status in ('pending', 'scheduled') then 'action.approved'
    when new.status = 'rejected' then 'action.rejected'
    when new.status = 'applied' then 'action.done'
    when new.status in ('failed', 'unknown') then 'action.failed'
    when new.status = 'undone' then 'action.undone'
  end;
  if event_name is null then return null; end if;
  select d.mail_account_id into account from decisions d where d.id = new.decision_id;
  perform webhook_note(account, event_name, jsonb_build_object('actionId', new.id, 'decisionId', new.decision_id, 'action', new.type, 'status', new.status, 'ruleId', new.rule_id, 'ruleName', new.rule_name));
  return null;
end $$;
create trigger webhook_action_insert after insert on actions_log for each row execute function webhook_on_action();
create trigger webhook_action_update after update of status on actions_log for each row when (old.status is distinct from new.status) execute function webhook_on_action();
