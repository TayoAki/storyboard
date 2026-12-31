import type { IconName } from "@/components/ui/Icon";

/** Shapes the mail screen works with in the browser: API answers after JSON, so every date is an ISO string. */

export type MailView = "inbox" | "starred" | "drafts" | "sent" | "archived" | "all";
export type MailOpName = "add_label" | "remove_label" | "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar";
export type MailAction = { op: MailOpName; label?: string };

export type Person = { name?: string; email: string };
export type ThreadRow = {
  threadId: string;
  participants: Person[];
  subject: string;
  snippet: string;
  latestAt: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
  labels: string[];
  hasDraft: boolean;
  /** "done": a rule acted on it. "waiting": a rule's action waits for approval. */
  acted: "done" | "waiting" | null;
};
export type ThreadPage = { threads: ThreadRow[]; nextCursor: string | null };

export type MailMessage = {
  id: string;
  threadId: string;
  from: Person;
  to: string[];
  cc?: string[];
  subject: string;
  bodyText: string;
  receivedAt: string;
  isOutbound: boolean;
  authPass: boolean;
  labels?: string[];
  isRead?: boolean;
  isArchived?: boolean;
  isStarred?: boolean;
  snippet?: string;
};
export type MailDraft = { draftId: string; threadId: string; to: string[]; cc: string[]; subject: string; body: string; updatedAt: string };
export type DecisionAction = { id: string; type: string; params: Record<string, string>; status: string; tier: number; error: string | null };
export type Decision = { id: string; messageId: string; ruleName: string | null; source: string | null; reason: string; confidence: number | null; status: string; createdAt: string; actions: DecisionAction[] };
export type ThreadData = { thread: { threadId: string; subject: string; messages: MailMessage[]; drafts: MailDraft[] }; decisions: Decision[] };

export type BatchItem = { position: number; op: MailOpName; label: string | null; target: { kind: "thread" | "message"; id: string }; status: string; changed: number; error: string | null };
export type Batch = {
  id: string; label: string | null; status: "queued" | "running" | "done" | "undoing" | "undone";
  total: number; processed: number; done: number; unchanged: number; failed: number; undone: number; undoable: boolean;
  createdAt: string; finishedAt: string | null; undoneAt: string | null; items?: BatchItem[];
};

export type MailFilters = { view: MailView; label?: string; q?: string; unread?: boolean };

export const VIEWS: { id: MailView; label: string; icon: IconName; empty: string }[] = [
  { id: "inbox", label: "Inbox", icon: "inbox", empty: "Nothing in your inbox. New mail shows up here on its own." },
  { id: "starred", label: "Starred", icon: "star", empty: "Nothing starred yet. Press s on a conversation to star it." },
  { id: "drafts", label: "Drafts", icon: "edit", empty: "No unsent drafts." },
  { id: "sent", label: "Sent", icon: "send", empty: "You have not sent anything yet." },
  { id: "archived", label: "Archived", icon: "archive", empty: "Nothing archived yet. Press e on a conversation to archive it." },
  { id: "all", label: "All mail", icon: "mail", empty: "This mailbox is empty." },
];
const VIEW_IDS = new Set<string>(VIEWS.map((view) => view.id));

/** The filters named in a page address. Anything unknown falls back to the inbox. */
export function filtersFromParams(params: { get(name: string): string | null }): MailFilters {
  const view = params.get("view");
  return {
    view: view && VIEW_IDS.has(view) ? (view as MailView) : "inbox",
    label: params.get("label")?.trim().slice(0, 100) || undefined,
    q: params.get("q")?.trim().slice(0, 500) || undefined,
    unread: params.get("unread") === "1" || undefined,
  };
}

function query(filters: MailFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.view !== "inbox") params.set("view", filters.view);
  if (filters.label) params.set("label", filters.label);
  if (filters.q) params.set("q", filters.q);
  if (filters.unread) params.set("unread", "1");
  return params;
}

/** The address of the mail screen for these filters, with a conversation open when `thread` is given. */
export function mailHref(filters: MailFilters, thread?: string | null): string {
  const params = query(filters);
  if (thread) params.set("thread", thread);
  const text = params.toString();
  return text ? `/mail?${text}` : "/mail";
}

/** The API address for one page of the list. */
export function listUrl(filters: MailFilters, cursor?: string | null, limit = 50): string {
  const params = query(filters);
  params.set("view", filters.view);
  params.set("limit", String(limit));
  if (cursor) params.set("cursor", cursor);
  return `/api/mail/threads?${params}`;
}

export const filtersKey = (filters: MailFilters) => `${filters.view}|${filters.label ?? ""}|${filters.q ?? ""}|${filters.unread ? 1 : 0}`;

/** What the list is called: the label, or the view. */
export const listTitle = (filters: MailFilters) => (filters.label ? `${filters.label}` : VIEWS.find((view) => view.id === filters.view)!.label);

/** Where the other engineer's writing screen lives. We only link to it. */
export const COMPOSE = {
  fresh: (to?: string) => (to ? `/mail/compose?to=${encodeURIComponent(to)}` : "/mail/compose"),
  reply: (messageId: string) => `/mail/compose?reply=${encodeURIComponent(messageId)}`,
  replyAll: (messageId: string) => `/mail/compose?replyAll=${encodeURIComponent(messageId)}`,
  forward: (messageId: string) => `/mail/compose?forward=${encodeURIComponent(messageId)}`,
  draft: (draftId: string) => `/mail/compose?draft=${encodeURIComponent(draftId)}`,
};

/** "Dana Whitfield", "Dana, Marcus", "Dana, Marcus +2". */
export function senderNames(people: Person[], max = 2): string {
  if (people.length === 0) return "(no one else)";
  const short = (person: Person) => (people.length > 1 ? (person.name?.split(" ")[0] ?? person.email.split("@")[0]!) : (person.name ?? person.email));
  const shown = people.slice(0, max).map(short).join(", ");
  return people.length > max ? `${shown} +${people.length - max}` : shown;
}
