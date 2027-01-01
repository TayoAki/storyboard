import type { CategoryColor } from "@app/core";
import type { MailReader, ThreadPage, ThreadSummary } from "@app/mail";
import { getCategory } from "./categories";
import type { Queryable } from "./db";
import { listMailThreads, type MailListInput, type MailThreadPage } from "./mail-client";
import { mailReaderFor } from "./mail-reader";
import type { MailAccount } from "./repo";

/** Mail by the category of its sender: one list per category, and the numbers beside them in the sidebar. */

/** Up to this many senders the mailbox itself is asked for their mail; for more, the list is read and sorted out here. */
const ASK_FOR = 40;
/** Pages read for one answer in that case. An answer can hold fewer rows than asked, or none: keep paging until the cursor is null. */
const SCAN_PAGES = 4;

const senderOf = (addresses: ReadonlySet<string>) => (thread: ThreadSummary) => thread.participants.some((person) => addresses.has(person.email.toLowerCase()));

function onlyFrom(reader: MailReader, emails: string[]): MailReader {
  const wanted = senderOf(new Set(emails));
  // The mailbox matches parts of an address, so "ann@x.com" also finds "joann@x.com": those are taken out again.
  if (emails.length <= ASK_FOR) {
    return { ...reader, listThreads: async (input) => { const page = await reader.listThreads({ ...input, filter: { from: emails } }); return { ...page, threads: page.threads.filter(wanted) }; } };
  }
  return {
    ...reader,
    listThreads: async (input) => {
      const threads: ThreadSummary[] = [];
      let cursor = input.cursor ?? null;
      for (let scanned = 0; scanned < SCAN_PAGES; scanned++) {
        const page: ThreadPage = await reader.listThreads({ ...input, cursor: cursor ?? undefined });
        threads.push(...page.threads.filter(wanted));
        cursor = page.nextCursor;
        if (!cursor || threads.length >= (input.limit ?? 50)) break;
      }
      return { threads, nextCursor: cursor };
    },
  };
}

/** One page of the conversations with the senders in a category. Null when the category does not exist in this mailbox. */
export async function listCategoryThreads(db: Queryable, account: MailAccount, categoryId: string, input: MailListInput, reader: MailReader = mailReaderFor(db, account)): Promise<MailThreadPage | null> {
  if (!(await getCategory(db, account.id, categoryId))) return null;
  const senders = await db.query<{ email: string }>(
    "select lower(s.email) as email from senders s join sender_category_assignments a on a.sender_id = s.id where s.mail_account_id = $1 and a.category_id = $2 order by 1", [account.id, categoryId]);
  if (senders.length === 0) return { threads: [], nextCursor: null };
  return listMailThreads(db, account, input, onlyFrom(reader, senders.map((sender) => sender.email)));
}

export type MailCategory = { id: string; name: string; color: CategoryColor; /** Unread conversations in the inbox. */ unread: number };

/** The categories that have senders, in their own order. `unread`: the unread conversations to count. */
export async function mailCategories(db: Queryable, accountId: string, unread: ThreadSummary[]): Promise<MailCategory[]> {
  const people = [...new Set(unread.flatMap((thread) => thread.participants.map((person) => person.email.toLowerCase())))];
  const [categories, known] = await Promise.all([
    db.query<Omit<MailCategory, "unread">>(
      "select c.id, c.name, c.color from sender_categories c where c.mail_account_id = $1 and exists (select 1 from sender_category_assignments a where a.category_id = c.id) order by c.position, lower(c.name)", [accountId]),
    db.query<{ email: string; category: string }>(
      "select lower(s.email) as email, a.category_id as category from senders s join sender_category_assignments a on a.sender_id = s.id where s.mail_account_id = $1 and a.category_id is not null and lower(s.email) = any($2::text[])", [accountId, people]),
  ]);
  return categories.map((category) => {
    const among = senderOf(new Set(known.filter((sender) => sender.category === category.id).map((sender) => sender.email)));
    return { ...category, unread: unread.filter(among).length };
  });
}
