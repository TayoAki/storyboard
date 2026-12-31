-- Mail screen: the sidebar's unread count reads the sandbox mailbox on every page load.
create index sandbox_messages_unread_inbox on sandbox_messages(mail_account_id, thread_id)
  where kind = 'inbound' and not is_read and not archived;
