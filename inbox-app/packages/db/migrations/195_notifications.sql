-- Notifications: the user's own Slack and Telegram channels, what to tell them, and a log of what was delivered.

create table notify_channels (
  id text primary key,                               -- ch_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,                                -- slack | telegram
  name text not null,
  -- linking (Telegram: waiting for the one-time code) | active | paused | removing
  status text not null,
  paused_reason text,                                -- shown to the user
  paused_by text,                                    -- user | failures
  -- Slack address, or Telegram bot token and callback secret: AES-256-GCM, see packages/db/src/notify/secrets.ts.
  secret_enc text not null,
  callback_secret_hash text,                         -- Telegram: SHA-256 of the secret its callbacks must carry
  secret_hint text not null,                         -- last characters, so the user can tell two channels apart
  bot_name text,                                     -- Telegram: the bot's user name, once checked
  chat_id text,                                      -- Telegram: the linked private chat
  chat_label text,
  receives_clicks boolean not null default false,    -- Telegram: the callback address is registered, so buttons work
  link_secret_hash text,                             -- one-time code that links a chat, SHA-256
  link_code_expires_at timestamptz,
  link_code_tries int not null default 0,
  link_code_user_id text references users(id) on delete set null,   -- who asked for the code
  linked_user_id text references users(id) on delete set null,      -- whose chat it is: decisions from it are theirs
  setup_error text,                                  -- why connecting failed, in plain words
  hourly_cap int not null default 10 check (hourly_cap between 1 and 60),
  failures int not null default 0,                   -- failed attempts in a row
  last_ok_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notify_channels_account on notify_channels(mail_account_id, created_at);

create table notify_settings (
  mail_account_id text primary key references mail_accounts(id) on delete cascade,
  quiet_on boolean not null default false,           -- in the time zone of account_settings
  quiet_start text not null default '22:00',
  quiet_end text not null default '07:00',
  review_channel_id text references notify_channels(id) on delete set null,
  review_kinds text[] not null default '{send,draft,change}',
  review_bundle_minutes int not null default 0 check (review_bundle_minutes between 0 and 1440),   -- 0: at once
  -- Items held for approval before this moment are never announced: turning the feature on does not replay the queue.
  review_since timestamptz,
  updated_at timestamptz not null default now()
);

-- One request made to Slack or Telegram. It may carry several notifications.
create table notify_messages (
  id text primary key,                               -- nm_<uuid>
  channel_id text not null references notify_channels(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,                                -- single | bundle | test
  items int not null,
  status text not null,                              -- sending | sent | failed | unknown
  external_id text,                                  -- Telegram message id
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index notify_messages_channel on notify_messages(channel_id, created_at desc);

-- One thing to tell the user. Sender, subject and reason only: never the text of an email.
create table notifications (
  id text primary key,                               -- nt_<uuid>
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  channel_id text not null references notify_channels(id) on delete cascade,
  kind text not null,                                -- rule | review | reminder | test
  dedupe_key text not null,                          -- "action:<id>": one notification per action, whatever is retried
  content jsonb not null default '{}',
  action_id text references actions_log(id) on delete cascade,
  bundled boolean not null default false,            -- the user asked for these to arrive together
  -- queued | sending | sent | failed | unknown (interrupted mid-request; never sent again) | cancelled
  status text not null default 'queued',
  hold_reason text,                                  -- why a queued one is waiting, or why it was cancelled
  send_after timestamptz not null default now(),
  attempts int not null default 0,
  message_id text references notify_messages(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (channel_id, dedupe_key)
);
create index notifications_waiting on notifications(channel_id, send_after) where status = 'queued';
create index notifications_account on notifications(mail_account_id, created_at desc);
create index notifications_action on notifications(action_id);

-- One pair of Approve / Reject buttons. The token itself exists only inside the Telegram message.
create table notify_button_tokens (
  id text primary key,
  notification_id text not null references notifications(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  channel_id text not null references notify_channels(id) on delete cascade,
  chat_id text not null,
  action_id text not null references actions_log(id) on delete cascade,
  token_hash text not null unique,                   -- SHA-256
  shown_hash text not null,                          -- fingerprint of the recipient and text the user was shown
  can_approve boolean not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  outcome text,
  created_at timestamptz not null default now()
);
create index notify_button_tokens_action on notify_button_tokens(action_id);
