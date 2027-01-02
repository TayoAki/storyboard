-- The assistant in Telegram. A private chat with a bot has no threads, so the channel remembers which conversation is going on and since when.
alter table notify_channels add column talk_chat text, add column talk_at timestamptz;
