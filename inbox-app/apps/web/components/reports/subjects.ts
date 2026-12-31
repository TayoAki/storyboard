import { getDb, mailReaderFor, type MailAccount } from "@app/db";

const LIMIT_MS = 2500;

/**
 * Subjects for a short list of conversations. The reports keep none, so they
 * are read from the mailbox for this page only. A mailbox that is slow or not
 * connected leaves them out; the page does not wait for it.
 */
export async function subjectsOf(account: MailAccount, threadIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (account.status !== "active" || threadIds.length === 0) return found;
  let stop: ReturnType<typeof setTimeout> | undefined;
  try {
    const reader = mailReaderFor(getDb(), account);
    const reading = Promise.allSettled(threadIds.slice(0, 25).map(async (id) => { const { subject } = await reader.getThread(id); if (subject) found.set(id, subject); }));
    await Promise.race([reading, new Promise((done) => (stop = setTimeout(done, LIMIT_MS)))]);
  } catch {
    // No reader for this mailbox: the page names the people instead.
  } finally {
    clearTimeout(stop);
  }
  return new Map(found);
}
