import { time, type SenderRow } from "./types";

export type Show = "review" | "all" | "unsubscribed" | "blocked" | "kept";

export const SHOW: { id: Show; label: string; icon: "inbox" | "list" | "mail" | "archive" | "check" }[] = [
  { id: "review", label: "To review", icon: "inbox" },
  { id: "all", label: "All senders", icon: "list" },
  { id: "unsubscribed", label: "Unsubscribed", icon: "mail" },
  { id: "blocked", label: "Not shown", icon: "archive" },
  { id: "kept", label: "Kept", icon: "check" },
];

/** How far back emails are counted. The value is the `?days=` of the page. */
export const PERIODS = [
  { value: "7", label: "Last week" },
  { value: "30", label: "Last month" },
  { value: "90", label: "Last 3 months" },
  { value: "365", label: "Last year" },
  { value: "all", label: "All time" },
] as const;
export type PeriodValue = (typeof PERIODS)[number]["value"];
export const periodFrom = (value: unknown, otherwise: PeriodValue): PeriodValue => PERIODS.find((item) => item.value === value)?.value ?? otherwise;

/** A sender with what they sent in the period that is shown. */
export type ListedSender = SenderRow & { emails: number; read: number; readKnown: number };

/** Nobody decided about them yet. */
export const isOpen = (sender: Pick<SenderRow, "status" | "blocked">) => sender.status === "new" && !sender.blocked;

const FEW = 0.2;
/** The share of their emails that was read, or null when that is not known. */
export const readShare = (sender: Pick<ListedSender, "read" | "readKnown">) => (sender.readKnown > 0 ? sender.read / sender.readKnown : null);
export const rarelyRead = (sender: ListedSender) => sender.readKnown >= 3 && readShare(sender)! < FEW;
/** Worth stopping: it is hardly read, or mostly archived and not known to be read. */
export const isSuggested = (sender: ListedSender) => isOpen(sender) && (rarelyRead(sender) || (sender.suggestion !== null && (readShare(sender) ?? 0) < 0.5));

export type Listing = { show: Show; query: string; onlyWithLink: boolean; /** "" any, "-" none, or a category's id. */ category: string };
export const LISTING: Listing = { show: "review", query: "", onlyWithLink: false, category: "" };

export function listed<T extends SenderRow>(senders: T[], { show, query, onlyWithLink, category }: Listing): T[] {
  const words = query.trim().toLowerCase();
  return senders.filter((sender) => {
    if (words && !sender.email.includes(words) && !(sender.name ?? "").toLowerCase().includes(words)) return false;
    if (show === "review" && (!isOpen(sender) || (onlyWithLink && !sender.unsubscribeHost))) return false;
    if (show === "unsubscribed" && sender.status !== "unsubscribed") return false;
    if (show === "blocked" && !sender.blocked) return false;
    if (show === "kept" && sender.status !== "kept") return false;
    return !category || (sender.category?.id ?? "-") === category;
  });
}

export type Sort = { key: "sender" | "emails" | "read"; direction: "asc" | "desc" };

export function sorted(senders: ListedSender[], { key, direction }: Sort): ListedSender[] {
  const flip = direction === "asc" ? 1 : -1;
  const name = (sender: ListedSender) => (sender.name || sender.email).toLowerCase();
  return [...senders].sort((a, b) => {
    const order = key === "sender" ? name(a).localeCompare(name(b)) : key === "emails" ? a.emails - b.emails
      // Senders whose reading is not known come last either way.
      : (readShare(a) ?? flip * 2) - (readShare(b) ?? flip * 2);
    return flip * order || b.emails - a.emails || time(b.lastSeenAt) - time(a.lastSeenAt) || a.email.localeCompare(b.email);
  });
}
