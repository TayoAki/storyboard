import type { SortState } from "@/components/ui";
import { daysSince, time, type SenderRow } from "./types";

export type Filters = {
  query: string;
  /** "" any · undecided · suggested · kept · unsubscribed · blocked */
  status: string;
  /** "" any · "3" / "10" / "30": at least that many emails in the last 30 days */
  volume: string;
  /** "" any · "7" / "30": wrote in the last N days · "quiet": nothing in 30 days */
  recency: string;
  hasLink: boolean;
  /** "" any · "-" none · a category id */
  category: string;
};

export const NO_FILTERS: Filters = { query: "", status: "", volume: "", recency: "", hasLink: false, category: "" };

export const isFiltered = (filters: Filters) => Boolean(filters.query.trim() || filters.status || filters.volume || filters.recency || filters.hasLink || filters.category);

export function applyFilters(senders: SenderRow[], filters: Filters): SenderRow[] {
  const query = filters.query.trim().toLowerCase();
  return senders.filter((sender) => {
    if (query && !sender.email.includes(query) && !(sender.name ?? "").toLowerCase().includes(query)) return false;
    if (filters.status === "undecided" && !(sender.status === "new" && !sender.blocked)) return false;
    if (filters.status === "suggested" && !sender.suggestion) return false;
    if (filters.status === "kept" && sender.status !== "kept") return false;
    if (filters.status === "unsubscribed" && sender.status !== "unsubscribed") return false;
    if (filters.status === "blocked" && !sender.blocked) return false;
    if (filters.volume && sender.recent < Number(filters.volume)) return false;
    if (filters.recency === "quiet" && daysSince(sender.lastSeenAt) <= 30) return false;
    if ((filters.recency === "7" || filters.recency === "30") && daysSince(sender.lastSeenAt) > Number(filters.recency)) return false;
    if (filters.hasLink && !sender.unsubscribeUrl) return false;
    if (filters.category && (sender.category?.id ?? "-") !== filters.category) return false;
    return true;
  });
}

const STATUS_ORDER = (sender: SenderRow) => (sender.blocked ? 3 : sender.status === "unsubscribed" ? 2 : sender.status === "kept" ? 1 : 0);

const READ: Record<string, (sender: SenderRow) => string | number> = {
  sender: (sender) => (sender.name || sender.email).toLowerCase(),
  total: (sender) => sender.total,
  recent: (sender) => sender.recent,
  archived: (sender) => sender.archived,
  lastSeenAt: (sender) => time(sender.lastSeenAt),
  status: STATUS_ORDER,
  category: (sender) => sender.category?.name?.toLowerCase() ?? "\uffff",
  link: (sender) => (sender.unsubscribeUrl ? 1 : 0),
};

/** Sorts the whole list, so paging shows the right rows (the Table would only sort the page it is given). */
export function sortSenders(senders: SenderRow[], sort: SortState): SenderRow[] {
  const read = READ[sort.key] ?? READ.total!;
  const flip = sort.direction === "asc" ? 1 : -1;
  return [...senders].sort((a, b) => {
    const x = read(a);
    const y = read(b);
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return flip * order || b.total - a.total || a.email.localeCompare(b.email);
  });
}

export type DomainRow = { domain: string; senders: SenderRow[]; total: number; recent: number; archived: number; lastSeenAt: number; withLink: number };

export function groupByDomain(senders: SenderRow[]): DomainRow[] {
  const groups = new Map<string, DomainRow>();
  for (const sender of senders) {
    const key = sender.domain || "(no domain)";
    const group = groups.get(key) ?? { domain: key, senders: [], total: 0, recent: 0, archived: 0, lastSeenAt: 0, withLink: 0 };
    group.senders.push(sender);
    group.total += sender.total;
    group.recent += sender.recent;
    group.archived += sender.archived;
    group.lastSeenAt = Math.max(group.lastSeenAt, time(sender.lastSeenAt));
    if (sender.unsubscribeUrl) group.withLink++;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total || a.domain.localeCompare(b.domain));
}
