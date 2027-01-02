import { cleanFileName, cleanMediaType, type MessageAttachment } from "@app/core";
import type { MailChange } from "./changes";
import type { AttachmentContent, OutgoingFile } from "./files";
import { isEmptyFilter, messageMeets, type FilterableMessage } from "./filter";
import type { ListThreadsInput } from "./provider";

/** What the development mailbox stores, and what its storage has to be able to do. */

export type SandboxMessage = {
  id: string;
  threadId: string;
  kind: "inbound" | "sent" | "draft";
  fromName: string | null;
  fromEmail: string;
  /** The first "To" recipient. Kept for existing callers; `toEmails` holds all of them. */
  toEmail: string;
  subject: string;
  body: string;
  labels: string[];
  archived: boolean;
  isRead: boolean;
  starred: boolean;
  authPass: boolean;
  /** For a draft: when it was last saved. */
  createdAt: Date;
  /** Every "To" recipient. Absent means just `toEmail`. */
  toEmails?: string[];
  cc?: string[];
  /** Raw headers as a provider would deliver them, e.g. {"List-Unsubscribe": "<https://…>", "Auto-Submitted": "auto-replied"}. */
  headers?: Record<string, string>;
  /** For a reply or reply draft: the message it answers. */
  inReplyTo?: string | null;
  /** In the spam folder. Absent means no. */
  spam?: boolean;
  /** In the trash. Absent means no. */
  trashed?: boolean;
};

export type SandboxPatch = Partial<Pick<SandboxMessage, "labels" | "archived" | "isRead" | "starred" | "kind" | "toEmail" | "toEmails" | "cc" | "subject" | "body" | "createdAt" | "spam" | "trashed" | "fromName" | "fromEmail">>;

/**
 * The header under which the sandbox's storage lists a message's attachments
 * (a JSON array of id, name, type and size). Kept by the storage itself, never
 * delivered by anyone: a header of this name on incoming mail is overwritten.
 */
export const SANDBOX_FILES_HEADER = "X-Sandbox-Attachments";

/** Storage for the development mailbox. Implemented by @app/db; in-memory in tests. */
export interface SandboxStore {
  get(id: string): Promise<SandboxMessage | null>;
  insert(message: SandboxMessage): Promise<void>;
  update(id: string, patch: SandboxPatch): Promise<void>;
  remove(id: string): Promise<void>;
  /** Ids of received messages, newest first. */
  listRecentInbound(limit: number): Promise<string[]>;
  /** Every message, sent mail and drafts included, in any order. */
  listAll(): Promise<SandboxMessage[]>;
  /** Every message of one conversation, in any order. */
  listThread(threadId: string): Promise<SandboxMessage[]>;
  /**
   * One page of conversations, already filtered and put in order, each with all
   * its messages outside spam, and in or out of the trash as the view asks. Absent: the provider reads everything and does
   * it itself (`pageInMemory`), which is the definition this must equal.
   */
  pageThreads?(input: ThreadPageQuery): Promise<SandboxMessage[][]>;
  /** Every label in use. Absent: taken from `listAll`. */
  labels?(): Promise<string[]>;
  /** The HTML version of a message, if it came with one. */
  html?(messageId: string): Promise<string | null>;
  /** Attachments with their content. Absent: this storage holds none. */
  files?: SandboxFiles;
  /** The mailbox's own log of changes. Absent: this storage keeps none. */
  history?: SandboxHistory;
}

/** `limit` conversations after a place in the list (newest first, then by id). `query` is trimmed and in lower case. */
export type ThreadPageQuery = Pick<ListThreadsInput, "view" | "label" | "filter" | "exclude"> & { query?: string; after: { time: number; threadId: string } | null; limit: number };

export interface SandboxFiles {
  read(messageId: string, attachmentId: string): Promise<AttachmentContent | null>;
  /** Keep only these files on a draft (null: keep all) and add the new ones, in one step. False when it is not a draft any more. */
  setOnDraft(draftId: string, keep: string[] | null, add: OutgoingFile[]): Promise<boolean>;
  /** Put copies of every file of one message on a draft. */
  copyToDraft(messageId: string, draftId: string): Promise<void>;
}
export interface SandboxHistory {
  /** The newest position handed out, and the oldest one still kept (both 0 when nothing ever changed). */
  range(): Promise<{ newest: string; oldest: string }>;
  /** Changes after `since`, oldest first. */
  after(since: string, limit: number): Promise<MailChange[]>;
}

/** Attachments as listed by the storage. Anything that is not a proper entry is left out. */
export function listedFiles(headers: Record<string, string> | undefined): MessageAttachment[] {
  const raw = headers?.[SANDBOX_FILES_HEADER];
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((file) => file && typeof file.id === "string").map((file) => ({ id: file.id, name: cleanFileName(file.name), type: cleanMediaType(file.type), size: Math.max(0, Number(file.size) || 0) }));
  } catch {
    return [];
  }
}

export const lower = (list: string[] | undefined) => [...new Set((list ?? []).map((address) => address.trim().toLowerCase()).filter(Boolean))];
export const recipients = (m: SandboxMessage) => (m.toEmails && m.toEmails.length > 0 ? m.toEmails : [m.toEmail]);
export const byTime = (a: SandboxMessage, b: SandboxMessage) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const reSubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

/** The bytes a message takes up here: its text and its files. */
export const sandboxSize = (message: Pick<SandboxMessage, "body" | "headers">): number => Buffer.byteLength(message.body) + listedFiles(message.headers).reduce((sum, file) => sum + file.size, 0);

const filterable = (m: SandboxMessage): FilterableMessage => ({
  fromName: m.fromName, fromEmail: m.fromEmail, recipients: [...recipients(m), ...(m.cc ?? [])], subject: m.subject, createdAt: m.createdAt, labels: m.labels,
  inbound: m.kind === "inbound", isRead: m.isRead, starred: m.starred, size: sandboxSize(m), files: listedFiles(m.headers).length,
});

/** What `pageThreads` means, worked out from every message. Slow on a large mailbox; the storage in Postgres does the same in SQL. */
export function pageInMemory(all: SandboxMessage[], input: ThreadPageQuery): SandboxMessage[][] {
  const { query, filter, after } = input;
  const exclude = (input.exclude ?? []).filter((entry) => !isEmptyFilter(entry));
  const groups = new Map<string, SandboxMessage[]>();
  for (const m of all) if (!m.spam && Boolean(m.trashed) === (input.view === "trash")) groups.set(m.threadId, [...(groups.get(m.threadId) ?? []), m]);
  const found: { threadId: string; time: number; rows: SandboxMessage[] }[] = [];
  for (const [threadId, rows] of groups) {
    const inbound = rows.filter((m) => m.kind === "inbound");
    const inInbox = inbound.some((m) => !m.archived);
    const keep =
      input.view === "inbox" ? inInbox
      : input.view === "archived" ? inbound.length > 0 && !inInbox
      : input.view === "sent" ? rows.some((m) => m.kind === "sent")
      : input.view === "drafts" ? rows.some((m) => m.kind === "draft")
      : input.view === "starred" ? rows.some((m) => m.starred)
      : true;
    if (!keep) continue;
    if (input.label && !rows.some((m) => m.labels.includes(input.label!))) continue;
    if (query && !rows.some((m) => [m.subject, m.fromEmail, m.fromName ?? "", ...recipients(m), ...(m.cc ?? []), m.body].some((text) => text.toLowerCase().includes(query)))) continue;
    if (filter && !rows.some((m) => messageMeets(filterable(m), filter))) continue;
    if (exclude.length > 0 && rows.some((m) => exclude.some((entry) => messageMeets(filterable(m), entry)))) continue;
    found.push({ threadId, time: Math.max(...rows.map((m) => m.createdAt.getTime())), rows });
  }
  // Newest first; the thread id breaks ties so the order, and so the cursor, is stable.
  found.sort((a, b) => b.time - a.time || (a.threadId < b.threadId ? -1 : 1));
  const rest = after ? found.filter((t) => t.time < after.time || (t.time === after.time && t.threadId > after.threadId)) : found;
  return rest.slice(0, input.limit).map((t) => t.rows);
}
