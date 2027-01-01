-- The assistant inside Slack. Everybody uses the one Slack app this installation has; a workspace is where it was added.
-- Who somebody in Slack is here is proved in one of two ways: they added the app themselves and came back from Slack, or
-- they sent the bot a code that this app showed them while signed in. Never the other way round: a link that the bot hands
-- out could be passed to somebody else, whose mailbox would then answer to the sender.
create table slack_workspaces (
  team_id text primary key,
  name text not null,
  bot_user_id text not null,
  token_enc text not null,
  added_by text references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table slack_people (
  team_id text not null references slack_workspaces(team_id) on delete cascade,
  slack_user_id text not null,
  user_id text not null references users(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,   -- the mailbox it answers about
  created_at timestamptz not null default now(),
  primary key (team_id, slack_user_id),
  unique (team_id, user_id)
);
-- The way to Slack and back ("install"), and the codes people send to the bot ("link"). Each works once.
create table slack_codes (
  code_hash text primary key,
  kind text not null check (kind in ('install', 'link')),
  user_id text not null references users(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  expires_at timestamptz not null
);
-- What a button under an answer would do, as the server prepared it. The button carries only the id.
create table slack_cards (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  chat_id text not null,
  card jsonb not null,
  status text not null default 'open' check (status in ('open', 'pressed', 'declined')),
  created_at timestamptz not null default now()
);
-- Slack repeats an event it thinks was missed. Kept for a day.
create table slack_events (
  id text primary key,
  received_at timestamptz not null default now()
);
-- With nobody left who uses it, the access to a workspace goes too.
create function slack_workspace_unused() returns trigger language plpgsql as $$
begin
  delete from slack_workspaces w where w.team_id = old.team_id and not exists (select 1 from slack_people p where p.team_id = w.team_id);
  return null;
end $$;
create trigger slack_people_gone after delete on slack_people for each row execute function slack_workspace_unused();
