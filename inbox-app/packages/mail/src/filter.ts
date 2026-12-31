import type { ThreadFilter } from "./provider";

/**
 * Filters over conversations, for searches, saved searches and inbox tabs.
 * The same filter is answered in three ways: in JavaScript (the in-memory
 * sandbox), in SQL (the Postgres sandbox, packages/db/src/sandbox-threads.ts)
 * and as a Gmail search. The first two are held equal by a test.
 */

/** What a filter looks at in one message. */
export type FilterableMessage = {
  fromName: string | null; fromEmail: string; recipients: string[]; subject: string; createdAt: Date; labels: string[];
  inbound: boolean; isRead: boolean; starred: boolean; size: number; files: number;
};

const has = (text: string, part: string) => text.toLowerCase().includes(part.trim().toLowerCase());
const parts = (list: string[] | undefined) => (list ?? []).map((entry) => entry.trim()).filter(Boolean);

/** True when this one message meets every condition of the filter. An empty filter is met by every message. */
export function messageMeets(message: FilterableMessage, filter: ThreadFilter): boolean {
  const from = parts(filter.from);
  if (from.length > 0 && !from.some((part) => has(message.fromEmail, part) || has(message.fromName ?? "", part))) return false;
  const to = parts(filter.to);
  if (to.length > 0 && !to.some((part) => message.recipients.some((address) => has(address, part)))) return false;
  if (filter.subject?.trim() && !has(message.subject, filter.subject)) return false;
  if (filter.after && message.createdAt < filter.after) return false;
  if (filter.before && message.createdAt >= filter.before) return false;
  if (filter.label && !message.labels.includes(filter.label)) return false;
  if (filter.hasAttachment && message.files === 0) return false;
  if (filter.minSize && message.size < filter.minSize) return false;
  if (filter.unread && !(message.inbound && !message.isRead)) return false;
  if (filter.starred && !message.starred) return false;
  return true;
}

export const isEmptyFilter = (filter: ThreadFilter | undefined): boolean =>
  !filter || (parts(filter.from).length === 0 && parts(filter.to).length === 0 && !filter.subject?.trim() && !filter.after && !filter.before && !filter.label && !filter.hasAttachment && !filter.minSize && !filter.unread && !filter.starred);

/** One value inside a Gmail search: in quotes, so nothing in it can add an operator. */
const quoted = (value: string) => `"${value.replace(/["\\\r\n]/g, " ").trim()}"`;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** A filter as Gmail search terms (documented operators). Gmail's own word matching applies, so results can differ from the sandbox's. */
export function gmailTerms(filter: ThreadFilter): string[] {
  const either = (operator: string, list: string[]) => (list.length === 1 ? `${operator}:${quoted(list[0]!)}` : `{${list.map((entry) => `${operator}:${quoted(entry)}`).join(" ")}}`);
  const terms: string[] = [];
  const from = parts(filter.from);
  const to = parts(filter.to);
  if (from.length > 0) terms.push(either("from", from));
  if (to.length > 0) terms.push(to.length === 1 ? `{to:${quoted(to[0]!)} cc:${quoted(to[0]!)}}` : `{${to.flatMap((entry) => [`to:${quoted(entry)}`, `cc:${quoted(entry)}`]).join(" ")}}`);
  if (filter.subject?.trim()) terms.push(`subject:${quoted(filter.subject)}`);
  // Gmail reads a number after these two as seconds since 1970; `after` leaves the second itself out.
  if (filter.after) terms.push(`after:${seconds(filter.after) - 1}`);
  if (filter.before) terms.push(`before:${seconds(filter.before)}`);
  if (filter.label) terms.push(`label:${quoted(filter.label)}`);
  if (filter.hasAttachment) terms.push("has:attachment");
  if (filter.minSize) terms.push(`larger:${Math.max(1, Math.floor(filter.minSize) - 1)}`);
  if (filter.unread) terms.push("is:unread");
  if (filter.starred) terms.push("is:starred");
  return terms;
}

/** "None of these" as Gmail search terms. */
export const gmailExclusions = (filters: ThreadFilter[]): string[] =>
  filters.map(gmailTerms).filter((terms) => terms.length > 0).map((terms) => `-(${terms.join(" ")})`);
