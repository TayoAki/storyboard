-- A follow-up that is being claimed while its mailbox is closing stops here, like actions and sends (403).
create trigger sequence_sends_closing_guard before update of status on sequence_sends
  for each row when (new.status = 'sending' and old.status is distinct from 'sending') execute function closing_mailbox_guard();
