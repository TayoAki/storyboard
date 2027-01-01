/** What the reply screens need about one conversation. Dates are ISO strings so the object can cross to the browser. */
export type ReplyItem = {
  id: string;
  /** The conversation's id in the mailbox. */
  threadId: string;
  /** One of the rules wrote an answer that is waiting in Drafts. */
  hasDraft: boolean;
  state: "needs_reply" | "waiting" | "unclassified";
  contactEmail: string;
  contactName: string | null;
  subject: string;
  reason: string | null;
  urgency: "low" | "normal" | "high";
  since: string;
  snoozedUntil: string | null;
  /** When a reminder is due. Null when reminders are off. */
  dueAt: string | null;
  /** No longer limits anything: a follow-up can be drafted on any waiting conversation, addressed to its tracked contact. */
  canFollowUp: boolean;
  followUp: { id: string; status: "queued" | "drafting" | "drafted" | "failed" | "undo_requested"; body: string | null; error: string | null } | null;
};

export type ReplyTab = "mine" | "theirs";
export type ReplySort = "oldest" | "newest" | "urgency";
export type ReplyFilter = "all" | "overdue" | "urgent" | "snoozed" | "unchecked" | "drafted";

const DAY = 86_400_000;
const RANK = { high: 0, normal: 1, low: 2 } as const;

export const tabOf = (item: ReplyItem): ReplyTab => (item.state === "waiting" ? "theirs" : "mine");
export const snoozed = (item: ReplyItem, now: number) => item.snoozedUntil !== null && Date.parse(item.snoozedUntil) > now;
export const overdue = (item: ReplyItem, now: number, overdueDays: number) => now - Date.parse(item.since) >= overdueDays * DAY;

/** Has waited as long as the user's reminder setting allows. */
export const due = (item: ReplyItem, now: number) => item.dueAt !== null && Date.parse(item.dueAt) <= now && !snoozed(item, now);

/** The rows one tab shows, after search, filter and sort. Snoozed rows appear only under the Snoozed filter. */
export function visibleItems(
  items: ReplyItem[],
  view: { tab: ReplyTab; query: string; filter: ReplyFilter; sort: ReplySort; now: number; overdueDays: number },
): ReplyItem[] {
  const words = view.query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = items.filter((item) => {
    if (tabOf(item) !== view.tab) return false;
    if (snoozed(item, view.now) !== (view.filter === "snoozed")) return false;
    if (view.filter === "overdue" && !overdue(item, view.now, view.overdueDays)) return false;
    if (view.filter === "urgent" && item.urgency !== "high") return false;
    if (view.filter === "unchecked" && item.state !== "unclassified") return false;
    if (view.filter === "drafted" && item.followUp?.status !== "drafted") return false;
    const text = `${item.contactName ?? ""} ${item.contactEmail} ${item.subject} ${item.reason ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const age = (a: ReplyItem, b: ReplyItem) => Date.parse(a.since) - Date.parse(b.since);
  return rows.sort((a, b) => (view.sort === "newest" ? age(b, a) : view.sort === "urgency" ? RANK[a.urgency] - RANK[b.urgency] || age(a, b) : age(a, b)));
}
