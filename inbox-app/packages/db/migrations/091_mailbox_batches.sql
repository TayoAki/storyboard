-- Things a signed-in person does to their own mailbox by hand, run by the worker:
-- a batch of reversible changes (undone as a whole), saving or deleting a draft, sending a draft.
create table mailbox_batches (
  id text primary key,
  mail_account_id text not null references mail_accounts(id) on delete cascade,
  kind text not null,                                -- ops | save_draft | delete_draft | send_draft
  label text,                                        -- optional words for a list, e.g. "Archive 12 conversations"
  -- ops:          queued | running | done | undoing | undone
  -- save_draft:   queued | working | done | failed
  -- delete_draft: queued | done | failed
  -- send_draft:   queued | sending | sent | failed | unknown | cancelled
  status text not null default 'queued',
  total int not null default 0,                      -- ops: number of items
  draft_id text,                                     -- the draft acted on (save_draft: set once it exists)
  draft_input jsonb,                                 -- save_draft: what to save; removed when the job ends
  send_after timestamptz,                            -- send_draft: not before this time
  result jsonb,                                      -- send_draft: {messageId}; save_draft: {created}
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  undone_at timestamptz
);
create index mailbox_batches_account on mailbox_batches(mail_account_id, created_at desc);
-- One live send per draft: a second request while one is queued, in flight or sent is refused.
create unique index mailbox_batches_one_send on mailbox_batches(mail_account_id, draft_id)
  where kind = 'send_draft' and status in ('queued', 'sending', 'sent');

create table mailbox_batch_items (
  batch_id text not null references mailbox_batches(id) on delete cascade,
  position int not null,
  op text not null,                                  -- add_label | remove_label | archive | unarchive | mark_read | mark_unread | star | unstar
  label text,                                        -- for the two label ops
  target_kind text not null,                         -- thread | message
  target_id text not null,
  -- pending | working | done | unchanged (nothing needed changing) | failed | undone
  status text not null default 'pending',
  inverses jsonb not null default '[]',              -- one entry per message this item changed, as returned by the mail provider
  working_on text,                                   -- the message being changed right now (crash repair)
  error text,
  primary key (batch_id, position)
);
