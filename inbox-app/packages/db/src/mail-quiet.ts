import { isQuietName } from "@app/core";
import type { ThreadSummary } from "@app/mail";
import type { Queryable } from "./db";

/**
 * Which of these conversations can wait: newsletters, offers and automatic
 * notices. Either the conversation carries such a label, or everybody in it
 * is a sender the person (or the app, for them) put in such a category.
 */
export async function quietThreads(db: Queryable, accountId: string, threads: ThreadSummary[]): Promise<Set<string>> {
  const quiet = new Set(threads.filter((thread) => thread.labels.some(isQuietName)).map((thread) => thread.threadId));
  const open = threads.filter((thread) => !quiet.has(thread.threadId) && thread.participants.length > 0);
  const people = [...new Set(open.flatMap((thread) => thread.participants.map((person) => person.email.toLowerCase())))];
  if (people.length === 0) return quiet;
  const rows = await db.query<{ email: string; category: string }>(
    "select lower(s.email) as email, c.name as category from senders s join sender_category_assignments a on a.sender_id = s.id join sender_categories c on c.id = a.category_id where s.mail_account_id = $1 and lower(s.email) = any($2::text[])",
    [accountId, people]);
  const senders = new Set(rows.filter((row) => isQuietName(row.category)).map((row) => row.email));
  for (const thread of open) if (thread.participants.every((person) => senders.has(person.email.toLowerCase()))) quiet.add(thread.threadId);
  return quiet;
}
