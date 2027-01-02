import type { IconName } from "@/components/ui/Icon";

/** Shapes the mail screen works with in the browser: API answers after JSON, so every date is an ISO string. */

export type MailView = "inbox" | "starred" | "drafts" | "sent" | "archived" | "trash" | "all";
export type MailOpName = "add_label" | "remove_label" | "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar" | "trash" | "untrash";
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
  /** What the app's rules left on it, the most pressing first: see RuleMarker in @app/db. */
  acted: "waiting" | "failed" | "done" | "scheduled" | null;
  /** Bytes, and number of files, when the mailbox said. */
  size?: number;
  files?: number;
  /** It can wait: a newsletter, an offer or an automatic notice. */
  quiet?: boolean;
};
export type ThreadPage = { threads: ThreadRow[]; nextCursor: string | null; /** Which mailbox answered (API only). */ mailbox?: string };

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
  isTrashed?: boolean;
  isStarred?: boolean;
  snippet?: string;
  attachments?: MailAttachment[];
};
/** Names, types and sizes only. The name came from the sender: show it as text. */
export type MailAttachment = { id: string; name: string; type: string; size: number };
export type MailDraft = { draftId: string; threadId: string; to: string[]; cc: string[]; subject: string; body: string; updatedAt: string; attachments?: MailAttachment[] };
export type DecisionAction = { id: string; type: string; params: Record<string, string>; status: string; tier: number; error: string | null; ruleName: string | null; note: string | null; runAt: string | null };
export type DecisionMatch = { ruleId: string | null; ruleName: string; source: string; reason: string; confidence: number | null };
export type Decision = { id: string; messageId: string; matches: DecisionMatch[]; reason: string; status: string; createdAt: string; actions: DecisionAction[] };
export type ThreadData = { thread: { threadId: string; subject: string; messages: MailMessage[]; drafts: MailDraft[] }; decisions: Decision[] };

export type BatchItem = { position: number; op: MailOpName; label: string | null; target: { kind: "thread" | "message"; id: string }; status: string; changed: number; error: string | null };
export type Batch = {
  id: string; label: string | null; status: "queued" | "running" | "done" | "undoing" | "undone";
  total: number; processed: number; done: number; unchanged: number; failed: number; undone: number; undoable: boolean;
  createdAt: string; finishedAt: string | null; undoneAt: string | null; items?: BatchItem[];
};

export type MailFilters = { view: MailView; label?: string; q?: string; unread?: boolean; /** An inbox tab of the user's, or "other". */ tab?: string; /** The id of a category of senders. */ category?: string };

export const VIEWS: { id: MailView; label: string; icon: IconName; empty: string }[] = [
  { id: "inbox", label: "Inbox", icon: "inbox", empty: "Nothing in your inbox. New mail shows up here on its own." },
  { id: "starred", label: "Starred", icon: "star", empty: "Nothing starred yet. Press s on a conversation to star it." },
  { id: "drafts", label: "Drafts", icon: "edit", empty: "No unsent drafts." },
  { id: "sent", label: "Sent", icon: "send", empty: "You have not sent anything yet." },
  { id: "archived", label: "Archived", icon: "archive", empty: "Nothing archived yet. Press e on a conversation to archive it." },
  { id: "trash", label: "Trash", icon: "trash", empty: "Nothing here. What you delete waits here until your mail service clears it out." },
  { id: "all", label: "All mail", icon: "mail", empty: "This mailbox is empty." },
];
const VIEW_IDS = new Set<string>(VIEWS.map((view) => view.id));

/** The filters named in a page address. Anything unknown falls back to the inbox. */
export function filtersFromParams(params: { get(name: string): string | null }): MailFilters {
  const view = params.get("view");
  const label = params.get("label")?.trim().slice(0, 100) || undefined;
  const id = (name: string) => (/^[A-Za-z0-9_-]{1,100}$/.test(params.get(name) ?? "") ? params.get(name)! : undefined);
  const category = label ? undefined : id("category");
  return {
    view: view && VIEW_IDS.has(view) ? (view as MailView) : "inbox",
    label,
    q: params.get("q")?.trim().slice(0, 500) || undefined,
    unread: params.get("unread") === "1" || undefined,
    ...(category ? { category } : (!view || view === "inbox") && !label && id("tab") ? { tab: id("tab") } : {}),
  };
}

function query(filters: MailFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.view !== "inbox") params.set("view", filters.view);
  if (filters.label) params.set("label", filters.label);
  if (filters.category) params.set("category", filters.category);
  if (filters.q) params.set("q", filters.q);
  if (filters.unread) params.set("unread", "1");
  if (filters.tab) params.set("tab", filters.tab);
  return params;
}

/** The address of the mail screen for these filters, with a conversation open when `thread` is given. */
export function mailHref(filters: MailFilters, thread?: string | null): string {
  const params = query(filters);
  if (thread) params.set("thread", thread);
  const text = params.toString();
  return text ? `/mail?${text}` : "/mail";
}

/** The address of one conversation on a page of its own. */
export const threadHref = (threadId: string) => `/mail/thread/${encodeURIComponent(threadId)}`;

/** The address of one message on a page of its own. */
export const messageHref = (messageId: string) => `/mail/message/${encodeURIComponent(messageId)}`;

/** The API address for one page of the list. */
export function listUrl(filters: MailFilters, cursor?: string | null, limit = 50): string {
  const params = query(filters);
  params.set("view", filters.view);
  params.set("limit", String(limit));
  if (cursor) params.set("cursor", cursor);
  return `/api/mail/threads?${params}`;
}

export const filtersKey = (filters: MailFilters) => `${filters.view}|${filters.label ?? ""}|${filters.q ?? ""}|${filters.unread ? 1 : 0}${filters.tab ? `|${filters.tab}` : ""}${filters.category ? `|in:${filters.category}` : ""}`;

/** What the list is called: the category, the label, or the view. */
export const listTitle = (filters: MailFilters, categories: { id: string; name: string }[] = []) => (filters.category ? (categories.find((category) => category.id === filters.category)?.name ?? "Category") : filters.label ? `${filters.label}` : VIEWS.find((view) => view.id === filters.view)!.label);

const compose = (name: string | null, id: string, returnTo: string) => `/mail/compose?${new URLSearchParams([...(name ? [[name, id]] : []), ["returnTo", returnTo]] as [string, string][])}`;

/** Links to the writing screen. `returnTo` is the screen it goes back to when the email is sent or dropped. */
export const COMPOSE = {
  fresh: (returnTo: string) => compose(null, "", returnTo),
  reply: (messageId: string, returnTo: string) => compose("reply", messageId, returnTo),
  replyAll: (messageId: string, returnTo: string) => compose("replyAll", messageId, returnTo),
  forward: (messageId: string, returnTo: string) => compose("forward", messageId, returnTo),
  draft: (draftId: string, returnTo: string) => compose("draft", draftId, returnTo),
};

/** "Dana Whitfield", "Dana, Marcus", "Dana, Marcus +2". */
export function senderNames(people: Person[], max = 2): string {
  if (people.length === 0) return "(no one else)";
  const short = (person: Person) => (people.length > 1 ? (person.name?.split(" ")[0] ?? person.email.split("@")[0]!) : (person.name ?? person.email));
  const shown = people.slice(0, max).map(short).join(", ");
  return people.length > max ? `${shown} +${people.length - max}` : shown;
}
