import { randomUUID } from "node:crypto";
import { cleanFileName, cleanMediaType, makeSnippet, parseMessageHeaders, type Address, type Message, type MessageAttachment } from "@app/core";
import { ChangesTooOld, comparePositions, isPosition, type MailChange, type MailChangePage } from "./changes";
import { AttachmentNotFound, AttachmentTooLarge, type AttachmentContent, type DraftFilesInput, type OutgoingFile } from "./files";
import {
  applyStateInverse, DraftNotFound, pageLimit,
  type Draft, type Inverse, type ListThreadsInput, type MailLabel, type MailProvider, type SaveDraftInput, type SaveDraftResult,
  type ThreadDetail, type ThreadPage, type ThreadSummary,
} from "./provider";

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
};

export type SandboxPatch = Partial<Pick<SandboxMessage, "labels" | "archived" | "isRead" | "starred" | "kind" | "toEmail" | "toEmails" | "cc" | "subject" | "body" | "createdAt" | "spam">>;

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
  /** Attachments with their content. Absent: this storage holds none. */
  files?: SandboxFiles;
  /** The mailbox's own log of changes. Absent: this storage keeps none. */
  history?: SandboxHistory;
}

export interface SandboxFiles {
  read(messageId: string, attachmentId: string): Promise<AttachmentContent | null>;
  /** Keep only these files on a draft (null: keep all) and add the new ones, in one step. False when it is not a draft any more. */
  setOnDraft(draftId: string, keep: string[] | null, add: OutgoingFile[]): Promise<boolean>;
}
export interface SandboxHistory {
  /** The newest position handed out, and the oldest one still kept (both 0 when nothing ever changed). */
  range(): Promise<{ newest: string; oldest: string }>;
  /** Changes after `since`, oldest first. */
  after(since: string, limit: number): Promise<MailChange[]>;
}

/** Attachments as listed by the storage. Anything that is not a proper entry is left out. */
function listedFiles(headers: Record<string, string> | undefined): MessageAttachment[] {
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

const lower = (list: string[] | undefined) => [...new Set((list ?? []).map((address) => address.trim().toLowerCase()).filter(Boolean))];
const recipients = (m: SandboxMessage) => (m.toEmails && m.toEmails.length > 0 ? m.toEmails : [m.toEmail]);
const byTime = (a: SandboxMessage, b: SandboxMessage) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const reSubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

const encodeCursor = (thread: ThreadSummary) => Buffer.from(JSON.stringify([thread.latestAt.getTime(), thread.threadId])).toString("base64url");
function decodeCursor(cursor: string): { time: number; threadId: string } {
  try {
    const [time, threadId] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof time === "number" && typeof threadId === "string") return { time, threadId };
  } catch {
    // fall through
  }
  throw new Error("Invalid cursor");
}

/** What is attached to a stored sandbox message, without the content. */
export const sandboxFiles = (message: Pick<SandboxMessage, "headers">): MessageAttachment[] => listedFiles(message.headers);

/** A fake mailbox that behaves like a real provider, for development and tests. */
export class SandboxMailProvider implements MailProvider {
  constructor(
    private store: SandboxStore,
    private ownerEmail: string,
  ) {}

  private async mustGet(id: string): Promise<SandboxMessage> {
    const message = await this.store.get(id);
    if (!message) throw new Error(`Message ${id} not found`);
    return message;
  }

  private toMessage(m: SandboxMessage): Message {
    return {
      id: m.id,
      threadId: m.threadId,
      from: { name: m.fromName ?? undefined, email: m.fromEmail },
      to: recipients(m),
      subject: m.subject,
      bodyText: m.body,
      receivedAt: m.createdAt,
      isOutbound: m.kind !== "inbound",
      authPass: m.authPass,
      cc: m.cc ?? [],
      labels: [...m.labels],
      isRead: m.isRead,
      isArchived: m.archived,
      isStarred: m.starred,
      snippet: makeSnippet(m.body),
      headers: parseMessageHeaders(m.headers),
      attachments: listedFiles(m.headers),
    };
  }

  private toDraft(m: SandboxMessage): Draft {
    return { draftId: m.id, threadId: m.threadId, inReplyToMessageId: m.inReplyTo ?? null, to: recipients(m), cc: m.cc ?? [], subject: m.subject, body: m.body, updatedAt: m.createdAt, attachments: listedFiles(m.headers) };
  }

  async getMessage(id: string): Promise<Message> {
    return this.toMessage(await this.mustGet(id));
  }

  listRecentMessageIds(limit: number): Promise<string[]> {
    return this.store.listRecentInbound(limit);
  }

  private summarize(threadId: string, rows: SandboxMessage[]): ThreadSummary {
    const owner = this.ownerEmail.toLowerCase();
    const sorted = [...rows].sort(byTime);
    const messages = sorted.filter((m) => m.kind !== "draft");
    const drafts = sorted.filter((m) => m.kind === "draft");
    const newest = messages[messages.length - 1] ?? drafts[drafts.length - 1]!;
    const participants: Address[] = [];
    const add = (email: string, name?: string | null) => {
      const address = email.toLowerCase();
      if (address && address !== owner && !participants.some((p) => p.email === address)) participants.push(name ? { name, email: address } : { email: address });
    };
    for (const m of messages.length > 0 ? messages : drafts) {
      add(m.fromEmail, m.fromName);
      for (const to of [...recipients(m), ...(m.cc ?? [])]) add(to);
    }
    return {
      threadId,
      participants,
      subject: newest.subject,
      snippet: makeSnippet(newest.body),
      latestAt: sorted[sorted.length - 1]!.createdAt,
      messageCount: messages.length,
      unread: messages.some((m) => m.kind === "inbound" && !m.isRead),
      starred: sorted.some((m) => m.starred),
      labels: [...new Set(sorted.flatMap((m) => m.labels))].sort(),
      hasDraft: drafts.length > 0,
    };
  }

  async listThreads(input: ListThreadsInput): Promise<ThreadPage> {
    const limit = pageLimit(input.limit);
    const after = input.cursor ? decodeCursor(input.cursor) : null;
    const query = input.query?.trim().toLowerCase();
    const groups = new Map<string, SandboxMessage[]>();
    for (const m of await this.store.listAll()) if (!m.spam) groups.set(m.threadId, [...(groups.get(m.threadId) ?? []), m]);

    const threads: ThreadSummary[] = [];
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
      threads.push(this.summarize(threadId, rows));
    }
    // Newest first; the thread id breaks ties so the order, and so the cursor, is stable.
    threads.sort((a, b) => b.latestAt.getTime() - a.latestAt.getTime() || (a.threadId < b.threadId ? -1 : 1));
    const rest = after ? threads.filter((t) => t.latestAt.getTime() < after.time || (t.latestAt.getTime() === after.time && t.threadId > after.threadId)) : threads;
    const page = rest.slice(0, limit);
    return { threads: page, nextCursor: rest.length > limit ? encodeCursor(page[page.length - 1]!) : null };
  }

  async getThread(threadId: string): Promise<ThreadDetail> {
    const rows = (await this.store.listThread(threadId)).sort(byTime);
    if (rows.length === 0) throw new Error(`Thread ${threadId} not found`);
    return {
      threadId,
      subject: rows[0]!.subject,
      messages: rows.filter((m) => m.kind !== "draft").map((m) => this.toMessage(m)),
      drafts: rows.filter((m) => m.kind === "draft").map((m) => this.toDraft(m)),
    };
  }

  async listLabels(): Promise<MailLabel[]> {
    const names = new Set((await this.store.listAll()).flatMap((m) => m.labels));
    return [...names].sort().map((name) => ({ name, type: "user" as const }));
  }

  async getDraft(draftId: string): Promise<Draft | null> {
    const m = await this.store.get(draftId);
    return m?.kind === "draft" ? this.toDraft(m) : null;
  }

  async markSpam(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).spam) return null;
    await this.store.update(messageId, { spam: true });
    return { op: "unmark_spam", messageId };
  }
  async unmarkSpam(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).spam) await this.store.update(messageId, { spam: false });
    return null;
  }

  /** Change one flag; null when it already had that value. */
  private async flag(messageId: string, field: "archived" | "isRead" | "starred", value: boolean, undo: "archive" | "unarchive" | "mark_read" | "mark_unread" | "star" | "unstar"): Promise<Inverse | null> {
    if ((await this.mustGet(messageId))[field] === value) return null;
    await this.store.update(messageId, { [field]: value });
    return { op: undo, messageId };
  }

  async addLabel(messageId: string, label: string): Promise<Inverse | null> {
    const m = await this.mustGet(messageId);
    if (m.labels.includes(label)) return null;
    await this.store.update(messageId, { labels: [...m.labels, label] });
    return { op: "remove_label", messageId, label };
  }

  async removeLabel(messageId: string, label: string): Promise<Inverse | null> {
    const m = await this.mustGet(messageId);
    if (!m.labels.includes(label)) return null;
    await this.store.update(messageId, { labels: m.labels.filter((existing) => existing !== label) });
    return { op: "add_label", messageId, label };
  }

  archive(messageId: string) {
    return this.flag(messageId, "archived", true, "unarchive");
  }
  unarchive(messageId: string) {
    return this.flag(messageId, "archived", false, "archive");
  }
  markRead(messageId: string) {
    return this.flag(messageId, "isRead", true, "mark_unread");
  }
  markUnread(messageId: string) {
    return this.flag(messageId, "isRead", false, "mark_read");
  }
  star(messageId: string) {
    return this.flag(messageId, "starred", true, "unstar");
  }
  unstar(messageId: string) {
    return this.flag(messageId, "starred", false, "star");
  }

  private async write(kind: "sent" | "draft", to: string[], subject: string, body: string, threadId: string, extra: { cc?: string[]; inReplyTo?: string | null } = {}): Promise<string> {
    const id = `sbx_${randomUUID()}`;
    await this.store.insert({
      id, threadId, kind, fromName: null, fromEmail: this.ownerEmail, toEmail: to[0] ?? "", toEmails: to, cc: extra.cc ?? [], inReplyTo: extra.inReplyTo ?? null,
      subject, body, labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
    });
    return id;
  }

  async createDraft(messageId: string, body: string) {
    const m = await this.mustGet(messageId);
    const { draftId } = await this.saveDraft({ inReplyToMessageId: messageId, to: [m.fromEmail], subject: reSubject(m.subject), body });
    return { draftId, inverse: { op: "delete_draft", draftId } as Inverse };
  }

  async saveDraft(input: SaveDraftInput): Promise<SaveDraftResult> {
    const to = lower(input.to);
    if (to.length === 0) throw new Error("A draft needs at least one recipient");
    const cc = lower(input.cc);
    if (input.draftId) {
      const existing = await this.store.get(input.draftId);
      if (existing?.kind !== "draft") throw new DraftNotFound(input.draftId);
      await this.store.update(input.draftId, { toEmail: to[0]!, toEmails: to, cc, subject: input.subject, body: input.body, createdAt: new Date() });
      return { draftId: input.draftId, created: false, inverse: null };
    }
    const answered = input.inReplyToMessageId ? await this.mustGet(input.inReplyToMessageId) : null;
    const threadId = input.threadId ?? answered?.threadId ?? `sbx_t_${randomUUID()}`;
    const draftId = await this.write("draft", to, input.subject, input.body, threadId, { cc, inReplyTo: answered?.id ?? null });
    return { draftId, created: true, inverse: { op: "delete_draft", draftId } };
  }

  async deleteDraft(draftId: string): Promise<void> {
    const draft = await this.store.get(draftId);
    // A draft the user already sent is no longer a draft: leave it alone.
    if (draft?.kind === "draft") await this.store.remove(draftId);
  }

  async setDraftFiles(draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]> {
    if (!this.store.files) throw new Error("This mailbox cannot hold attachments");
    const done = await this.store.files.setOnDraft(draftId, files.keep === "all" ? null : files.keep.map((file) => file.id), files.add);
    const draft = done ? await this.store.get(draftId) : null;
    if (draft?.kind !== "draft") throw new DraftNotFound(draftId);
    return listedFiles(draft.headers);
  }

  async readAttachment(messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent> {
    const listed = listedFiles((await this.store.get(messageId))?.headers).find((file) => file.id === attachmentId);
    if (!listed) throw new AttachmentNotFound();
    if (listed.size > maxBytes) throw new AttachmentTooLarge();
    const file = await this.store.files?.read(messageId, attachmentId);
    if (!file) throw new AttachmentNotFound();
    return file;
  }

  private get history(): SandboxHistory {
    if (!this.store.history) throw new Error("This mailbox keeps no history of changes");
    return this.store.history;
  }

  async changePosition(): Promise<string> {
    return (await this.history.range()).newest;
  }

  async listChanges({ since, limit = 200 }: { since: string; limit?: number }): Promise<MailChangePage> {
    if (!isPosition(since)) throw new ChangesTooOld(since);
    const { newest, oldest } = await this.history.range();
    // Something after `since` has been thrown away, or the position is from another mailbox.
    if (comparePositions(since, newest) > 0 || (BigInt(oldest) > 0n && BigInt(since) < BigInt(oldest) - 1n)) throw new ChangesTooOld(since);
    const size = Math.max(1, Math.min(500, limit));
    const changes = await this.history.after(since, size);
    const position = changes.at(-1)?.position ?? since;
    return { changes, position, more: changes.length === size };
  }

  async send(input: { to: string; subject: string; body: string }) {
    return { messageId: await this.write("sent", [input.to], input.subject, input.body, `sbx_t_${randomUUID()}`) };
  }

  async reply(messageId: string, body: string) {
    const m = await this.mustGet(messageId);
    return { messageId: await this.write("sent", [m.fromEmail], reSubject(m.subject), body, m.threadId, { inReplyTo: m.id }) };
  }

  async forward(messageId: string, to: string) {
    const m = await this.mustGet(messageId);
    return { messageId: await this.write("sent", [to], `Fwd: ${m.subject}`, m.body, m.threadId) };
  }

  /** The draft becomes a sent message and keeps its id. */
  async sendDraft(draftId: string) {
    const draft = await this.store.get(draftId);
    if (draft?.kind !== "draft") throw new DraftNotFound(draftId);
    await this.store.update(draftId, { kind: "sent", createdAt: new Date() });
    return { messageId: draftId };
  }

  async applyInverse(inverse: Inverse): Promise<void> {
    if (inverse.op === "delete_draft") return this.deleteDraft(inverse.draftId);
    return applyStateInverse(this, inverse);
  }
}
