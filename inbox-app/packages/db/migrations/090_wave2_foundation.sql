-- Wave 2 foundation: richer sandbox mail, approval bookkeeping, exact event matching, reprocessing.

-- Sandbox mailbox: several recipients, cc, raw headers, and what a message answers.
alter table sandbox_messages
  add column to_emails text[],                       -- every "To" recipient; null means just to_email
  add column cc text[] not null default '{}',
  add column headers jsonb not null default '{}',    -- raw header name -> value, e.g. {"List-Unsubscribe": "<https://...>"}
  add column in_reply_to text;                       -- the message a reply or reply draft answers
create index sandbox_messages_thread on sandbox_messages(mail_account_id, thread_id);

-- Approving or rejecting an action no longer erases why it had to ask.
alter table actions_log
  add column asked boolean not null default false,   -- policy said "ask" when the action was planned
  add column ask_reason text;                        -- policy's reason for asking, kept for good
update actions_log set asked = true
  where status in ('awaiting_approval', 'rejected') or policy_reason in ('Approved by user', 'Rejected by user');
-- For actions already decided the original reason was overwritten and cannot be recovered.
update actions_log set ask_reason = policy_reason where status = 'awaiting_approval';

-- Which email a push was about, so received and processed can be matched exactly.
alter table inbound_events add column message_id text;
update inbound_events set message_id = payload->>'messageId' where payload ? 'messageId';
create index inbound_events_message on inbound_events(mail_account_id, message_id);

-- Reprocessing: an email no rule matched can be checked again on request.
alter table decisions
  add column reprocessed_at timestamptz,             -- last time the decision was replaced by a reprocess
  add column reprocess_count int not null default 0;
-- The job a backfill queued for a result, when it is not the email's first-time job.
alter table lab_results add column backfill_job_key text;
