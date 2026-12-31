import { getDb, mailReaderFor, type MailAccount } from "@app/db";

/** The mailbox's label names, for the forms. A convenience: when the mailbox cannot be read, names are typed by hand. */
export async function labelNames(account: MailAccount): Promise<string[]> {
  try {
    return (await mailReaderFor(getDb(), account).listLabels()).map((label) => label.name);
  } catch {
    return [];
  }
}
