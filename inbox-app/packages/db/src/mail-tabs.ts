import { randomUUID } from "node:crypto";
import { isBlankSearch, readSearch, searchQuery, type SearchFields } from "@app/core";
import type { MailReader } from "@app/mail";
import type { Db, Queryable } from "./db";
import { mailCategories, type MailCategory } from "./mail-categories";
import { listMailThreads, type MailListInput, type MailThreadPage } from "./mail-client";
import { pinnedProjects, type SidebarProject } from "./project-mail";
import { mailReaderFor } from "./mail-reader";
import type { MailAccount } from "./repo";
import { getAccountSettings } from "./settings";

/**
 * Saved searches, and the inbox tabs a person defines. Both hold the same
 * fields. A tab shows the inbox conversations that match it; "Other" shows
 * the ones no tab matches. A conversation that matches two tabs is in both,
 * so nothing can be hidden by the order of the tabs.
 */
export const MAX_TABS = 8;
export const MAX_SEARCHES = 100;
export const OTHER_TAB = "other";
export type NamedSearch = { id: string; name: string; search: SearchFields; createdAt: Date; lastUsedAt?: Date | null };
export type SavedResult = { ok: true; id: string } | { ok: false; error: string };

type Kind = "tab" | "search";
const TABLE: Record<Kind, string> = { tab: "mail_tabs", search: "mail_searches" };
const toNamed = (row: any): NamedSearch => ({ id: row.id, name: row.name, search: readSearch(row.search).fields, createdAt: row.created_at, ...("last_used_at" in row ? { lastUsedAt: row.last_used_at } : {}) });
const isDuplicate = (error: unknown) => (error as { code?: string }).code === "23505";

function check(kind: Kind, input: { name: string; search: SearchFields }): string | null {
  if (!input.name.trim()) return "Give it a name.";
  if (input.name.trim().length > 60) return "Use a name of at most 60 characters.";
  if (isBlankSearch(JSON.parse(stored(kind, input.search)))) return kind === "tab" ? "Say which emails belong in this tab." : "Search for something first.";
  if (kind === "tab" && input.name.trim().toLowerCase() === OTHER_TAB) return "“Other” is the name of the tab for everything else. Choose another name.";
  return null;
}
/** What a tab can go by: lasting traits of an email, not words, days or a view (a tab is always about the inbox). */
const tabSearch = ({ from, to, subject, label, files, minMb, unread, starred }: SearchFields): SearchFields => ({ from, to, subject, label, files, minMb, unread, starred });
const stored = (kind: Kind, search: SearchFields) => JSON.stringify(kind === "tab" ? tabSearch(search) : search);

const list = (kind: Kind) => async (db: Queryable, accountId: string): Promise<NamedSearch[]> =>
  (await db.query(`select * from ${TABLE[kind]} where mail_account_id = $1 order by ${kind === "tab" ? "position, created_at" : "lower(name)"}`, [accountId])).map(toNamed);
const get = (kind: Kind) => async (db: Queryable, accountId: string, id: string): Promise<NamedSearch | null> => {
  const [row] = await db.query(`select * from ${TABLE[kind]} where mail_account_id = $1 and id = $2`, [accountId, id]);
  return row ? toNamed(row) : null;
};
const save = (kind: Kind) => async (db: Db, accountId: string, input: { id?: string; name: string; search: SearchFields }): Promise<SavedResult | null> => {
  const problem = check(kind, input);
  if (problem) return { ok: false, error: problem };
  const name = input.name.trim();
  try {
    return await db.tx(async (tx) => {
      if (input.id) {
        const rows = await tx.query(`update ${TABLE[kind]} set name = $3, search = $4${kind === "tab" ? ", updated_at = now()" : ""} where mail_account_id = $1 and id = $2 returning id`, [accountId, input.id, name, stored(kind, input.search)]);
        return rows.length > 0 ? { ok: true as const, id: input.id } : null;
      }
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`${TABLE[kind]}:${accountId}`]);
      const [{ n }] = (await tx.query(`select count(*)::int as n from ${TABLE[kind]} where mail_account_id = $1`, [accountId])) as [{ n: number }];
      const max = kind === "tab" ? MAX_TABS : MAX_SEARCHES;
      if (n >= max) return { ok: false as const, error: kind === "tab" ? `You can have up to ${max} tabs.` : `You can save up to ${max} searches.` };
      const id = `${kind === "tab" ? "tab" : "srch"}_${randomUUID()}`;
      if (kind === "tab") await tx.query("insert into mail_tabs (id, mail_account_id, name, search, position) select $1, $2, $3, $4, coalesce(max(position), -1) + 1 from mail_tabs where mail_account_id = $2", [id, accountId, name, stored(kind, input.search)]);
      else await tx.query("insert into mail_searches (id, mail_account_id, name, search) values ($1, $2, $3, $4)", [id, accountId, name, stored(kind, input.search)]);
      return { ok: true as const, id };
    });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, error: `You already have ${kind === "tab" ? "a tab" : "a saved search"} called “${name}”.` };
    throw error;
  }
};
const remove = (kind: Kind) => async (db: Queryable, accountId: string, id: string): Promise<boolean> =>
  (await db.query(`delete from ${TABLE[kind]} where mail_account_id = $1 and id = $2 returning id`, [accountId, id])).length > 0;

export const listMailTabs = list("tab");
export const getMailTab = get("tab");
/** Null: there is no such tab in this mailbox. */
export const saveMailTab = save("tab");
export const deleteMailTab = remove("tab");
export const listMailSearches = list("search");
export const getMailSearch = get("search");
export const saveMailSearch = save("search");
export const deleteMailSearch = remove("search");
export const touchMailSearch = (db: Queryable, accountId: string, id: string) => db.query("update mail_searches set last_used_at = now() where mail_account_id = $1 and id = $2", [accountId, id]);

/** Put the tabs in this order. Refused (false) unless exactly this mailbox's tabs are named. */
export async function orderMailTabs(db: Db, accountId: string, ids: string[]): Promise<boolean> {
  return db.tx(async (tx) => {
    const own = (await tx.query<{ id: string }>("select id from mail_tabs where mail_account_id = $1 for update", [accountId])).map((row) => row.id);
    if (own.length !== ids.length || new Set(ids).size !== ids.length || !ids.every((id) => own.includes(id))) return false;
    await tx.query("update mail_tabs t set position = o.n - 1 from unnest($2::text[]) with ordinality as o(id, n) where t.id = o.id and t.mail_account_id = $1", [accountId, ids]);
    return true;
  });
}

type Extra = Pick<Parameters<MailReader["listThreads"]>[0], "filter" | "exclude">;
/** The same reader, with these conditions added to every list it gives. */
const narrowed = (reader: MailReader, extra: Extra): MailReader => ({ ...reader, listThreads: (input) => reader.listThreads({ ...input, ...extra }) });

/** One page of conversations that match a search. */
export async function searchMail(db: Queryable, account: MailAccount, fields: SearchFields, page: { cursor?: string; limit?: number } = {}, reader: MailReader = mailReaderFor(db, account)): Promise<MailThreadPage> {
  const { timezone } = await getAccountSettings(db, account.id);
  const { filter, ...rest } = searchQuery(fields, timezone);
  return listMailThreads(db, account, { ...rest, ...page }, narrowed(reader, { filter }));
}

/**
 * One page of an inbox tab. Null when the tab does not exist (deleted, or
 * another mailbox's). A search typed by the person narrows the tab further.
 */
export async function listTabThreads(db: Queryable, account: MailAccount, tab: string, input: Omit<MailListInput, "view">, reader: MailReader = mailReaderFor(db, account)): Promise<MailThreadPage | null> {
  const { timezone } = await getAccountSettings(db, account.id);
  const tabs = await listMailTabs(db, account.id);
  if (tab === OTHER_TAB) {
    const exclude = tabs.map((entry) => asFilter(entry.search, timezone));
    return listMailThreads(db, account, { ...input, view: "inbox" }, narrowed(reader, { exclude }));
  }
  const found = tabs.find((entry) => entry.id === tab);
  return found ? listMailThreads(db, account, { ...input, view: "inbox" }, narrowed(reader, { filter: asFilter(found.search, timezone) })) : null;
}
function asFilter(search: SearchFields, timezone: string) {
  const { filter, label } = searchQuery(search, timezone);
  return { ...filter, ...(label ? { label } : {}) };
}

/** Counted to here; a larger number shows as "99+". */
const COUNT_LIMIT = 100;
/** `tabs` is by tab id, "other" included. `unreadByLabel` counts the inbox only. */
export type MailOverviewCounts = { labels: string[]; all: number; unread: number; tabs: Record<string, number>; unreadByLabel: Record<string, number>; categories: MailCategory[]; projects: SidebarProject[] };

/** The labels and sender categories, and how many conversations are in the inbox, in each of its tabs, and unread under each label and category. */
export async function mailOverview(db: Queryable, account: MailAccount, reader: MailReader = mailReaderFor(db, account)): Promise<MailOverviewCounts> {
  const { timezone } = await getAccountSettings(db, account.id);
  const tabs = await listMailTabs(db, account.id);
  const filters = tabs.map((tab) => asFilter(tab.search, timezone));
  const inbox = { view: "inbox" as const, limit: COUNT_LIMIT };
  const [labels, all, ...pages] = await Promise.all([
    reader.listLabels(), reader.listThreads(inbox),
    ...filters.map((filter) => reader.listThreads({ ...inbox, filter })),
    ...(tabs.length > 0 ? [reader.listThreads({ ...inbox, exclude: filters })] : []),
  ]);
  const unread = all.threads.filter((thread) => thread.unread);
  const unreadByLabel: Record<string, number> = {};
  for (const label of unread.flatMap((thread) => thread.labels)) unreadByLabel[label] = (unreadByLabel[label] ?? 0) + 1;
  return {
    labels: labels.map((label) => label.name), all: all.threads.length, unread: unread.length,
    tabs: Object.fromEntries(pages.map((page, index) => [tabs[index]?.id ?? OTHER_TAB, page.threads.length])),
    unreadByLabel,
    categories: await mailCategories(db, account.id, unread),
    projects: await pinnedProjects(db, account.id, unread),
  };
}
