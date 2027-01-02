-- Notifications on a person's own phones and computers, through the browser (Web Push).
-- One channel of kind 'push' per person and mailbox; each device that was switched on is a row here.
create table push_devices (
  id text primary key,                               -- pd_<uuid>
  channel_id text not null references notify_channels(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  -- Signing out, or being signed out from elsewhere, ends the notifications too.
  session_id text not null references sessions(id) on delete cascade,
  endpoint_hash text not null,                       -- SHA-256 of the address, to recognise the device
  secret_enc text not null,                          -- the address and keys the browser gave us, encrypted
  label text not null,                               -- "Chrome on Android"
  last_ok_at timestamptz,
  created_at timestamptz not null default now(),
  unique (channel_id, endpoint_hash)
);
create index push_devices_session on push_devices(session_id);
create index push_devices_endpoint on push_devices(endpoint_hash);
create unique index notify_channels_one_push on notify_channels(mail_account_id, linked_user_id) where kind = 'push';

-- Someone who leaves the mailbox takes their devices with them (see 330_team_access.sql, which clears linked_user_id).
create function push_channel_unlinked() returns trigger language plpgsql as $$
begin
  delete from push_devices where channel_id = new.id;
  new.status := 'paused';
  new.paused_by := 'user';
  new.paused_reason := 'The person whose devices these were no longer works in this mailbox.';
  return new;
end $$;
create trigger push_channel_unlinked before update of linked_user_id on notify_channels
  for each row when (new.kind = 'push' and old.linked_user_id is not null and new.linked_user_id is null) execute function push_channel_unlinked();
