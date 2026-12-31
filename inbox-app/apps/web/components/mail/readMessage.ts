import type { Message } from "@app/core";
import { getDb, isMailNotFound, mailReaderFor, type MailAccount } from "@app/db";

/** One email of this mailbox. Null when it is not there; throws when the mailbox cannot be read. */
export async function readMessage(account: MailAccount, id: string): Promise<Message | null> {
  try {
    return await mailReaderFor(getDb(), account).getMessage(id);
  } catch (error) {
    if (isMailNotFound(error)) return null;
    throw error;
  }
}
