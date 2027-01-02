import type { MailAction, MailFilters, MailMessage, ThreadData, ThreadPage, ThreadRow } from "./types";

/** Pure list logic for the mail screen: ordering, what an action does to a row, and folding fresh server pages into what is on screen. */

/** Newest first; the id breaks ties, as the mailbox does. */
export const byNewest = (a: ThreadRow, b: ThreadRow) => (a.latestAt === b.latestAt ? (a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0) : a.latestAt < b.latestAt ? 1 : -1);

/** The row after an action, or null when the action takes it out of the list being shown. */
export function applyToRow(row: ThreadRow, action: MailAction, filters: MailFilters): ThreadRow | null {
  switch (action.op) {
    case "archive":
      return filters.view === "inbox" ? null : row;
    case "unarchive":
      return filters.view === "archived" ? null : row;
    case "mark_read":
      return { ...row, unread: false };
    case "mark_unread":
      return { ...row, unread: true };
    case "star":
      return { ...row, starred: true };
    case "unstar":
      return filters.view === "starred" ? null : { ...row, starred: false };
    case "add_label":
      return action.label && !row.labels.includes(action.label) ? { ...row, labels: [...row.labels, action.label].sort() } : row;
    case "remove_label":
      if (action.label && filters.label === action.label) return null;
      return { ...row, labels: row.labels.filter((label) => label !== action.label) };
    case "trash":
      return filters.view === "trash" ? row : null;
    case "untrash":
      return filters.view === "trash" ? null : row;
  }
}

/** Changes not yet confirmed by the mailbox, per conversation, in the order they were made. */
export type Pending = Map<string, MailAction[]>;

/** A server row as it should look while changes to it are still on their way. Null: hidden for now. */
export function withPending(row: ThreadRow, pending: Pending, filters: MailFilters): ThreadRow | null {
  let current: ThreadRow | null = row;
  for (const action of pending.get(row.threadId) ?? []) {
    if (!current) return null;
    current = applyToRow(current, action, filters);
  }
  return current;
}

/** Adds rows that are not in the list yet (next page, restored rows) and keeps the order. Rows already present are replaced. */
export function addRows(current: ThreadRow[], more: ThreadRow[]): ThreadRow[] {
  if (more.length === 0) return current;
  const incoming = new Map(more.map((row) => [row.threadId, row]));
  return [...current.filter((row) => !incoming.has(row.threadId)), ...incoming.values()].sort(byNewest);
}

/**
 * Folds a fresh first page into the rows on screen.
 *
 * - A row the page still has is updated in place.
 * - A row inside the page's range that the page no longer has (archived
 *   elsewhere, deleted) is removed, unless its id is in `keep`.
 * - New rows go in, in order. With `hold` (the user has scrolled down, so the
 *   list must not move), anything that would land above the top row, a moved
 *   row included, is returned in `incoming` instead and the list stays put.
 */
export function mergeFirstPage(current: ThreadRow[], page: ThreadPage, options: { hold?: boolean; keep?: ReadonlySet<string> } = {}): { rows: ThreadRow[]; incoming: ThreadRow[] } {
  const fresh = new Map(page.threads.map((row) => [row.threadId, row]));
  const last = page.threads[page.threads.length - 1];
  const inRange = (row: ThreadRow) => page.nextCursor === null || (last !== undefined && byNewest(row, last) <= 0);
  const top = current[0];
  const incoming: ThreadRow[] = [];
  const seen = new Set<string>();
  const rows: ThreadRow[] = [];
  for (const row of current) {
    seen.add(row.threadId);
    const update = fresh.get(row.threadId);
    if (update) {
      if (options.hold && update.latestAt !== row.latestAt && top && byNewest(update, top) < 0) {
        rows.push(row);
        incoming.push(update);
      } else rows.push(update);
    } else if (!inRange(row) || options.keep?.has(row.threadId)) rows.push(row);
  }
  for (const row of page.threads) {
    if (seen.has(row.threadId)) continue;
    if (options.hold && top && byNewest(row, top) < 0) incoming.push(row);
    else rows.push(row);
  }
  return { rows: rows.sort(byNewest), incoming };
}

/**
 * True when a fresh first page does not reach down to the newest row on
 * screen, so there may be conversations in between that neither has. Happens
 * when more than a page of mail arrived since the last look.
 */
export function leavesGap(current: ThreadRow[], page: ThreadPage): boolean {
  const last = page.threads[page.threads.length - 1];
  if (page.nextCursor === null || !last || current.length === 0) return false;
  const onScreen = new Set(current.map((row) => row.threadId));
  return !page.threads.some((row) => onScreen.has(row.threadId)) && byNewest(last, current[0]!) < 0;
}

/** The open conversation after an action, before the mailbox has confirmed it. */
export function applyToThread(data: ThreadData, action: MailAction): ThreadData {
  const change = (message: MailMessage): MailMessage => {
    switch (action.op) {
      case "archive":
        return message.isOutbound ? message : { ...message, isArchived: true };
      case "unarchive":
        return message.isOutbound ? message : { ...message, isArchived: false };
      case "mark_read":
        return { ...message, isRead: true };
      case "mark_unread":
        return message.isOutbound ? message : { ...message, isRead: false };
      case "star":
        return message;
      case "unstar":
        return { ...message, isStarred: false };
      case "add_label":
        return action.label && !(message.labels ?? []).includes(action.label) ? { ...message, labels: [...(message.labels ?? []), action.label] } : message;
      case "remove_label":
        return { ...message, labels: (message.labels ?? []).filter((label) => label !== action.label) };
      case "trash":
        return { ...message, isTrashed: true };
      case "untrash":
        return { ...message, isTrashed: false };
    }
  };
  const messages = data.thread.messages.map(change);
  // A star on a conversation shows as soon as any message has it.
  if (action.op === "star" && messages.length > 0) messages[messages.length - 1] = { ...messages[messages.length - 1]!, isStarred: true };
  return { ...data, thread: { ...data.thread, messages } };
}

/** The state of an open conversation, read from its messages. */
export function threadState(data: ThreadData) {
  const { messages } = data.thread;
  const received = messages.filter((message) => !message.isOutbound);
  return {
    unread: received.some((message) => message.isRead === false),
    starred: messages.some((message) => message.isStarred),
    inInbox: received.some((message) => message.isArchived !== true),
    hasReceived: received.length > 0,
    inTrash: messages.length > 0 && messages.every((message) => message.isTrashed === true),
    labels: [...new Set(messages.flatMap((message) => message.labels ?? []))].sort(),
  };
}

/** Words for a finished change: "Archived", "Archived 3 conversations". */
export function describeChange(action: MailAction, count: number): string {
  if (count === 1) {
    const one = { archive: "Archived", unarchive: "Moved to the inbox", mark_read: "Marked read", mark_unread: "Marked unread", star: "Starred", unstar: "Star removed", add_label: `Labelled “${action.label}”`, remove_label: `Removed “${action.label}”`, trash: "Deleted", untrash: "Put back" };
    return one[action.op];
  }
  const what = `${count.toLocaleString("en")} conversations`;
  switch (action.op) {
    case "archive": return `Archived ${what}`;
    case "unarchive": return `Moved ${what} to the inbox`;
    case "mark_read": return `Marked ${what} read`;
    case "mark_unread": return `Marked ${what} unread`;
    case "star": return `Starred ${what}`;
    case "unstar": return `Removed the star from ${what}`;
    case "add_label": return `Labelled ${what} “${action.label}”`;
    case "remove_label": return `Removed “${action.label}” from ${what}`;
    case "trash": return `Deleted ${what}`;
    case "untrash": return `Put ${what} back`;
  }
}
