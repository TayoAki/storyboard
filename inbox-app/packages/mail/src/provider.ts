import type { Address, Message, MessageAttachment } from "@app/core";
import type { MailChangePage } from "./changes";
import type { AttachmentContent, DraftFilesInput } from "./files";

/**
 * A reversible change to one message. The same shape describes a change to
 * make (`MailOp` + a message id) and how to reverse one (`Inverse`), so every
 * state change has a counterpart: add_label/remove_label, archive/unarchive,
 * mark_read/mark_unread, star/unstar, trash/untrash. Only a person may ask for
 * `trash`: no rule, cleanup or other automatic work makes one (see ACTION types in @app/core).
 */
export type MailOp =
  | { op: "add_label"; label: string }
  | { op: "remove_label"; label: string }
  | { op: "archive" }
  | { op: "unarchive" }
  | { op: "mark_read" }
  | { op: "mark_unread" }
  | { op: "star" }
  | { op: "unstar" }
  | { op: "trash" }
  /** `to`: where it was, in the provider's own terms, as `trash` wrote it in its inverse. Absent: the provider picks (the inbox for received mail). */
  | { op: "untrash"; to?: string };

export type MailOpName = MailOp["op"];
export const MAIL_OP_NAMES: readonly MailOpName[] = ["add_label", "remove_label", "archive", "unarchive", "mark_read", "mark_unread", "star", "unstar", "trash", "untrash"];

/** How to reverse a reversible action. Stored with every applied action. */
export type Inverse =
  | { op: "add_label"; messageId: string; label: string }
  | { op: "remove_label"; messageId: string; label: string }
  | { op: "archive"; messageId: string }
  | { op: "unarchive"; messageId: string }
  | { op: "mark_read"; messageId: string }
  | { op: "mark_unread"; messageId: string }
  | { op: "star"; messageId: string }
  | { op: "unstar"; messageId: string }
  | { op: "trash"; messageId: string }
  | { op: "untrash"; messageId: string; to?: string }
  | { op: "delete_draft"; draftId: string }
  | { op: "unmark_spam"; messageId: string }
  /** Undo filing in a folder. `label` is null when it was there before; `unarchive` is false when the message was already out of the inbox. */
  | { op: "unfile"; messageId: string; label: string | null; unarchive: boolean };

/** Which threads `listThreads` returns. */
export type ThreadView =
  /** At least one received message is in the inbox. */
  | "inbox"
  /** Has received mail, none of it in the inbox. */
  | "archived"
  /** The account owner sent at least one message. */
  | "sent"
  /** Has an unsent draft (including a new draft that is not a reply). */
  | "drafts"
  /** At least one message is starred. */
  | "starred"
  /** Has messages in the trash. Only those are shown; every other view leaves them out. */
  | "trash"
  /** Everything, drafts included, except what is in spam or the trash. */
  | "all";
export const THREAD_VIEWS: readonly ThreadView[] = ["inbox", "archived", "sent", "drafts", "starred", "trash", "all"];

/** Conditions on one message. All that are given must hold; for `from` and `to` one entry of the list is enough. */
export type ThreadFilter = {
  /** Parts of the sender's address or name. */
  from?: string[];
  /** Parts of an address on To or Cc. */
  to?: string[];
  subject?: string;
  /** From this moment on. */
  after?: Date;
  /** Before this moment. */
  before?: Date;
  /** A label name. */
  label?: string;
  hasAttachment?: true;
  /** At least this many bytes, attachments included. */
  minSize?: number;
  /** Received and not read yet. */
  unread?: true;
  starred?: true;
};

export type ListThreadsInput = {
  view: ThreadView;
  /** Only threads where a message carries this label (a label name, as in `listLabels`). */
  label?: string;
  /**
   * Free-text search. The sandbox matches the words, case-insensitively, as a
   * substring of subject, sender, recipients or body. Gmail receives it as a
   * Gmail search query, so its operators (from:, has:attachment, ...) work there only.
   */
  query?: string;
  /** Only conversations with one message that meets every condition here. */
  filter?: ThreadFilter;
  /** Leave out conversations with a message that meets any of these. An empty filter leaves out nothing. */
  exclude?: ThreadFilter[];
  /** `nextCursor` from the previous page. Omit for the first page. */
  cursor?: string;
  /** Page size, 1 to 100. Default 25. */
  limit?: number;
};

export type ThreadSummary = {
  threadId: string;
  /** Everyone on the thread except the account owner, in order of first appearance. On a draft-only thread: its recipients. */
  participants: Address[];
  /** Subject of the newest message (or of the draft on a draft-only thread). */
  subject: string;
  /** Preview of the newest message. */
  snippet: string;
  /** When the newest message (or draft change) happened. Threads are listed newest first by this. */
  latestAt: Date;
  /** Sent and received messages. Drafts are not counted. */
  messageCount: number;
  /** True when any received message is unread. */
  unread: boolean;
  starred: boolean;
  /** Label names found on any message of the thread, sorted. */
  labels: string[];
  hasDraft: boolean;
  /** Bytes of all its messages, attachments included. Absent when the provider did not say. */
  size?: number;
  /** How many files came with it. Absent when the provider did not say. */
  files?: number;
};

export type ReadThreadOptions = { trashed?: boolean };

export type ThreadPage = {
  threads: ThreadSummary[];
  /** Pass back as `cursor` for the next page. Null on the last page. */
  nextCursor: string | null;
};

export type Draft = {
  draftId: string;
  /** The conversation the draft belongs to. Always set: a new draft gets a thread of its own. */
  threadId: string;
  /** The message the draft answers, when the provider reports it. */
  inReplyToMessageId: string | null;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  updatedAt: Date;
  /** Who it goes out as. Absent when the provider did not say. */
  from?: Address;
  /** Files on the draft, without their content. Absent when the provider did not say. */
  attachments?: MessageAttachment[];
};

export type ThreadDetail = {
  threadId: string;
  /** Subject of the first message. */
  subject: string;
  /** Sent and received messages, oldest first, with full text bodies, recipients and flags. Drafts are not here. */
  messages: Message[];
  /** Unsent drafts on the thread, oldest first. Usually none or one. */
  drafts: Draft[];
};

export type MailLabel = {
  /** What to pass as `label` everywhere in this interface: the label's name. */
  name: string;
  /** "user" for labels the user (or this app) made; "system" for provider categories. State labels (inbox, unread, starred, ...) are never listed. */
  type: "user" | "system";
};

export type SaveDraftInput = {
  /** Set to update an existing draft; omit to create one. */
  draftId?: string;
  /** Put the draft on this conversation. Omit for a new conversation. Ignored on update. */
  threadId?: string;
  /** The message being answered. Its thread is used when `threadId` is omitted. Ignored on update. */
  inReplyToMessageId?: string;
  /** Recipients, at least one. Always supplied by the caller; a provider never picks or adds one. */
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  /**
   * Send as this address and name. The address must be one of `listSendAs`; a
   * provider refuses any other. Omit for the mailbox's own address, or, on an
   * update, to leave it as it is.
   */
  from?: Address;
};

/** An address this mailbox may send as, as the mail service itself says. */
export type SendAsAddress = { email: string; name?: string; primary: boolean };

export type SaveDraftResult = {
  draftId: string;
  /** True when a new draft was made, false when an existing one was changed. */
  created: boolean;
  /** `delete_draft` for a new draft. Null for an update: the earlier text is not kept, so an edit cannot be undone. */
  inverse: Inverse | null;
};

/** Thrown by draft methods when the draft does not exist (deleted, or already sent). */
export class DraftNotFound extends Error {
  constructor(draftId: string) {
    super(`Draft ${draftId} was not found. It may have been deleted or already sent.`);
    this.name = "DraftNotFound";
  }
}

/** The read-only half of a mail provider. Safe to hand to code that must never change a mailbox. */
export interface MailReader {
  getMessage(id: string): Promise<Message>;
  /** Read-only: ids of the most recent received messages, newest first. Used by dry runs and backfill. */
  listRecentMessageIds(limit: number): Promise<string[]>;
  /** One page of conversations, newest first, with a cursor that stays valid when new mail arrives. */
  listThreads(input: ListThreadsInput): Promise<ThreadPage>;
  /**
   * One conversation in full. Throws when the thread does not exist. Messages
   * in the trash are left out, unless all of them are there. With `trashed`:
   * only those in the trash.
   */
  getThread(threadId: string, options?: ReadThreadOptions): Promise<ThreadDetail>;
  listLabels(): Promise<MailLabel[]>;
  /** Null when the draft does not exist (deleted or already sent). */
  getDraft(draftId: string): Promise<Draft | null>;
}

/** Two further read-only abilities, kept apart from `MailReader` so its holders (dry runs, cleanup) see only what they need. */
export interface MailDetailsReader {
  /** One attachment of a message, with its content. Throws AttachmentNotFound, or AttachmentTooLarge past `maxBytes`. */
  readAttachment(messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent>;
  /**
   * The HTML version of a message exactly as it was sent, or null when it has
   * none. It is hostile until proven otherwise: it may only ever be handed to
   * `cleanEmailHtml` in @app/core. Throws when the message does not exist.
   */
  readHtml(messageId: string): Promise<string | null>;
  /** The addresses this mailbox may send as: its own, and aliases the mail service has verified. */
  listSendAs(): Promise<SendAsAddress[]>;
  /** Where the mailbox's history stands now. Changes made from here on are returned by `listChanges({ since })`. */
  changePosition(): Promise<string>;
  /** Changes after `since`, whoever made them, oldest first. Throws ChangesTooOld when the history no longer reaches back that far. */
  listChanges(input: { since: string; limit?: number }): Promise<MailChangePage>;
}

/**
 * The only way the app touches a mailbox. Reversible writes return their
 * inverse, or null when nothing changed (so there is nothing to undo).
 */
export interface MailProvider extends MailReader, MailDetailsReader {
  addLabel(messageId: string, label: string): Promise<Inverse | null>;
  removeLabel(messageId: string, label: string): Promise<Inverse | null>;
  archive(messageId: string): Promise<Inverse | null>;
  unarchive(messageId: string): Promise<Inverse | null>;
  markRead(messageId: string): Promise<Inverse | null>;
  markUnread(messageId: string): Promise<Inverse | null>;
  star(messageId: string): Promise<Inverse | null>;
  unstar(messageId: string): Promise<Inverse | null>;
  /** Move to the trash. Nothing is removed for good: the mailbox's own service empties its trash after a while. */
  trash(messageId: string): Promise<Inverse | null>;
  /** Take out of the trash again. */
  untrash(messageId: string, to?: string): Promise<Inverse | null>;
  /** Move to the spam folder. Deliberately not a `MailOp`: only a rule or a person's explicit choice may do it. */
  markSpam(messageId: string): Promise<Inverse | null>;
  /** Take out of spam and put back in the inbox. */
  unmarkSpam(messageId: string): Promise<Inverse | null>;

  /** A reply draft to the sender of `messageId`. Kept for rule actions; new code should use `saveDraft`. */
  createDraft(messageId: string, body: string): Promise<{ draftId: string; inverse: Inverse }>;
  /** Create a draft, or replace the recipients, subject and body of an existing one. Nothing is sent. */
  saveDraft(input: SaveDraftInput): Promise<SaveDraftResult>;
  /** Delete an unsent draft. Deleting a draft that is already gone is not an error. Cannot be undone. */
  deleteDraft(draftId: string): Promise<void>;
  /**
   * Decide which files an unsent draft carries. Its text and recipients are
   * left alone, and `saveDraft` leaves the files alone in turn. Repeating the
   * same call changes nothing more. Throws DraftNotFound when it is gone.
   */
  setDraftFiles(draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]>;

  /** Outbound: cannot be undone. */
  send(input: { to: string; subject: string; body: string }): Promise<{ messageId: string }>;
  /** `automatic` marks the reply as sent by a machine where the provider allows it, so that no other machine answers it. */
  reply(messageId: string, body: string, options?: { automatic?: boolean }): Promise<{ messageId: string }>;
  /** Pass a message on with its attachments. A `note` is put above it. */
  forward(messageId: string, to: string, options?: { note?: string }): Promise<{ messageId: string }>;
  /** Outbound: sends a draft exactly as saved, to the recipients saved on it. Throws DraftNotFound when it is gone. */
  sendDraft(draftId: string): Promise<{ messageId: string }>;

  /** Reverse one change. Handles every member of `Inverse`; applying one twice changes nothing more. */
  applyInverse(inverse: Inverse): Promise<void>;
}

/** Run one reversible change on one message through the provider's own method. Returns its inverse, or null when nothing changed. */
export function applyMailOp(provider: MailProvider, messageId: string, op: MailOp): Promise<Inverse | null> {
  switch (op.op) {
    case "add_label":
      return provider.addLabel(messageId, op.label);
    case "remove_label":
      return provider.removeLabel(messageId, op.label);
    case "archive":
      return provider.archive(messageId);
    case "unarchive":
      return provider.unarchive(messageId);
    case "mark_read":
      return provider.markRead(messageId);
    case "mark_unread":
      return provider.markUnread(messageId);
    case "star":
      return provider.star(messageId);
    case "unstar":
      return provider.unstar(messageId);
    case "trash":
      return provider.trash(messageId);
    case "untrash":
      return provider.untrash(messageId, op.to);
  }
}

const OPPOSITE: Record<MailOpName, MailOpName> = {
  add_label: "remove_label", remove_label: "add_label", archive: "unarchive", unarchive: "archive",
  mark_read: "mark_unread", mark_unread: "mark_read", star: "unstar", unstar: "star", trash: "untrash", untrash: "trash",
};

/** The inverse a change would have if it did change something. Used only to repair a record after a crash. */
export function inverseOf(messageId: string, op: MailOp): Inverse {
  const opposite = OPPOSITE[op.op];
  return (opposite === "add_label" || opposite === "remove_label" ? { op: opposite, messageId, label: (op as { label: string }).label } : { op: opposite, messageId }) as Inverse;
}

/**
 * Apply a message-state inverse (everything except `delete_draft`) through
 * the provider's direct methods. Shared by both providers' `applyInverse`.
 */
export async function applyStateInverse(provider: MailProvider, inverse: Exclude<Inverse, { op: "delete_draft" }>): Promise<void> {
  if (inverse.op === "unmark_spam") return void (await provider.unmarkSpam(inverse.messageId));
  if (inverse.op === "unfile") {
    if (inverse.unarchive) await provider.unarchive(inverse.messageId);
    if (inverse.label) await provider.removeLabel(inverse.messageId, inverse.label);
    return;
  }
  await applyMailOp(provider, inverse.messageId, inverse as MailOp);
}

/** File a message in a folder. Gmail has no folders: there, being in one means carrying its label and being out of the inbox. */
export async function moveToFolder(provider: MailProvider, messageId: string, folder: string): Promise<Inverse | null> {
  const labelled = await provider.addLabel(messageId, folder);
  const archived = await provider.archive(messageId);
  return labelled || archived ? { op: "unfile", messageId, label: labelled ? folder : null, unarchive: Boolean(archived) } : null;
}

/** Clamp a page size to 1..100, default 25. */
export const pageLimit = (limit: number | undefined) => Math.min(100, Math.max(1, Math.floor(limit ?? 25) || 25));

/** The part of a conversation that is shown: what is not in the trash, or all of it when nothing else is left. Asked for the trash: only what is in it. */
export function outOfTrash<T>(items: T[], inTrash: (item: T) => boolean, options: ReadThreadOptions = {}): T[] {
  if (options.trashed) return items.filter(inTrash);
  const left = items.filter((item) => !inTrash(item));
  return left.length > 0 ? left : items;
}

/** A wrapper that exposes only the read methods, so a holder cannot change the mailbox even by casting. */
export function readOnly(provider: MailReader): MailReader {
  return {
    getMessage: (id) => provider.getMessage(id),
    listRecentMessageIds: (limit) => provider.listRecentMessageIds(limit),
    listThreads: (input) => provider.listThreads(input),
    getThread: (threadId, options) => provider.getThread(threadId, options),
    listLabels: () => provider.listLabels(),
    getDraft: (draftId) => provider.getDraft(draftId),
  };
}

/** The same idea for attachments and history: an object that can read them and do nothing else. */
export function detailsOnly(provider: MailDetailsReader): MailDetailsReader {
  return {
    readAttachment: (messageId, attachmentId, maxBytes) => provider.readAttachment(messageId, attachmentId, maxBytes),
    readHtml: (messageId) => provider.readHtml(messageId),
    listSendAs: () => provider.listSendAs(),
    changePosition: () => provider.changePosition(),
    listChanges: (input) => provider.listChanges(input),
  };
}
