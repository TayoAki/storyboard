import { randomUUID } from "node:crypto";
import { makeSnippet, parseMessageHeaders, type Address, type Message, type MessageAttachment } from "@app/core";
import { ChangesTooOld, comparePositions, isPosition, type MailChangePage } from "./changes";
import { AttachmentNotFound, AttachmentTooLarge, type AttachmentContent, type DraftFilesInput } from "./files";
import { forwardBody, forwardSubject } from "./forward";
import {
  applyStateInverse, DraftNotFound, outOfTrash, pageLimit,
  type Draft, type Inverse, type ListThreadsInput, type MailLabel, type MailProvider, type SaveDraftInput, type SaveDraftResult,
  type SendAsAddress, type ThreadDetail, type ThreadPage, type ThreadSummary, type ReadThreadOptions,
} from "./provider";
import { byTime, listedFiles, lower, pageInMemory, recipients, reSubject, sandboxSize, type SandboxHistory, type SandboxMessage, type SandboxStore, type ThreadPageQuery } from "./sandbox-messages";

export { SANDBOX_FILES_HEADER, pageInMemory, sandboxSize, type SandboxFiles, type SandboxHistory, type SandboxMessage, type SandboxPatch, type SandboxStore, type ThreadPageQuery } from "./sandbox-messages";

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
      ...(m.trashed ? { isTrashed: true } : {}),
      isStarred: m.starred,
      snippet: makeSnippet(m.body),
      headers: parseMessageHeaders(m.headers),
      attachments: listedFiles(m.headers),
    };
  }

  private toDraft(m: SandboxMessage): Draft {
    return { draftId: m.id, threadId: m.threadId, inReplyToMessageId: m.inReplyTo ?? null, to: recipients(m), cc: m.cc ?? [], subject: m.subject, body: m.body, updatedAt: m.createdAt, from: { name: m.fromName ?? undefined, email: m.fromEmail }, attachments: listedFiles(m.headers) };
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
      // The owner may write under another of their own addresses: that is not another person.
      if (m.kind === "inbound") add(m.fromEmail, m.fromName);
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
      size: sorted.reduce((sum, m) => sum + sandboxSize(m), 0),
      files: messages.reduce((sum, m) => sum + listedFiles(m.headers).length, 0),
    };
  }

  async listThreads(input: ListThreadsInput): Promise<ThreadPage> {
    const limit = pageLimit(input.limit);
    const after = input.cursor ? decodeCursor(input.cursor) : null;
    const query = input.query?.trim().toLowerCase();
    const ask: ThreadPageQuery = { view: input.view, label: input.label, query: query || undefined, filter: input.filter, exclude: input.exclude, after, limit: limit + 1 };
    const groups = this.store.pageThreads ? await this.store.pageThreads(ask) : pageInMemory(await this.store.listAll(), ask);
    const threads = groups.slice(0, limit).map((rows) => this.summarize(rows[0]!.threadId, rows));
    return { threads, nextCursor: groups.length > limit ? encodeCursor(threads[threads.length - 1]!) : null };
  }

  async getThread(threadId: string, options?: ReadThreadOptions): Promise<ThreadDetail> {
    const rows = outOfTrash((await this.store.listThread(threadId)).sort(byTime), (m) => m.trashed === true, options);
    if (rows.length === 0) throw new Error(`Thread ${threadId} not found`);
    return {
      threadId,
      subject: rows[0]!.subject,
      messages: rows.filter((m) => m.kind !== "draft").map((m) => this.toMessage(m)),
      drafts: rows.filter((m) => m.kind === "draft").map((m) => this.toDraft(m)),
    };
  }

  async listLabels(): Promise<MailLabel[]> {
    const names = new Set(this.store.labels ? await this.store.labels() : (await this.store.listAll()).flatMap((m) => m.labels));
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

  async trash(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).trashed) return null;
    await this.store.update(messageId, { trashed: true });
    return { op: "untrash", messageId };
  }
  /** Back to where it was: the inbox or the archive is still noted on the message. */
  async untrash(messageId: string): Promise<Inverse | null> {
    if (!(await this.mustGet(messageId)).trashed) return null;
    await this.store.update(messageId, { trashed: false });
    return { op: "trash", messageId };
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

  private async write(kind: "sent" | "draft", to: string[], subject: string, body: string, threadId: string, extra: { cc?: string[]; inReplyTo?: string | null; from?: Address; headers?: Record<string, string> } = {}): Promise<string> {
    const id = `sbx_${randomUUID()}`;
    await this.store.insert({
      id, threadId, kind, fromName: extra.from?.name ?? null, fromEmail: extra.from?.email ?? this.ownerEmail, ...(extra.headers ? { headers: extra.headers } : {}), toEmail: to[0] ?? "", toEmails: to, cc: extra.cc ?? [], inReplyTo: extra.inReplyTo ?? null,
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
    const from = input.from ? { email: input.from.email.trim().toLowerCase(), name: input.from.name?.trim() || undefined } : undefined;
    if (from && !(await this.listSendAs()).some((entry) => entry.email === from.email)) throw new Error(`This mailbox may not send as ${from.email}`);
    if (input.draftId) {
      const existing = await this.store.get(input.draftId);
      if (existing?.kind !== "draft") throw new DraftNotFound(input.draftId);
      await this.store.update(input.draftId, { toEmail: to[0]!, toEmails: to, cc, subject: input.subject, body: input.body, createdAt: new Date(), ...(from ? { fromEmail: from.email, fromName: from.name ?? null } : {}) });
      return { draftId: input.draftId, created: false, inverse: null };
    }
    const answered = input.inReplyToMessageId ? await this.mustGet(input.inReplyToMessageId) : null;
    const threadId = input.threadId ?? answered?.threadId ?? `sbx_t_${randomUUID()}`;
    const draftId = await this.write("draft", to, input.subject, input.body, threadId, { cc, inReplyTo: answered?.id ?? null, from });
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

  async readHtml(messageId: string): Promise<string | null> {
    await this.mustGet(messageId);
    return (await this.store.html?.(messageId)) ?? null;
  }

  /** The sandbox has two pretend aliases on the mailbox's own domain, so that sending as another address can be tried. */
  async listSendAs(): Promise<SendAsAddress[]> {
    const own = this.ownerEmail.toLowerCase();
    const domain = own.split("@")[1];
    const aliases = domain ? ["hello", "support"].map((name) => `${name}@${domain}`).filter((email) => email !== own) : [];
    return [{ email: own, primary: true }, ...aliases.map((email) => ({ email, primary: false }))];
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

  async reply(messageId: string, body: string, options: { automatic?: boolean } = {}) {
    const m = await this.mustGet(messageId);
    const headers = options.automatic ? { "Auto-Submitted": "auto-replied" } : undefined;
    return { messageId: await this.write("sent", [m.fromEmail], reSubject(m.subject), body, m.threadId, { inReplyTo: m.id, headers }) };
  }

  /** Written as a draft first and sent once its files are on it: it never goes out without them. */
  async forward(messageId: string, to: string, options: { note?: string } = {}) {
    const m = await this.mustGet(messageId);
    const note = options.note?.trim();
    const body = note ? forwardBody(note, this.toMessage(m)) : m.body;
    const draftId = await this.write("draft", [to], forwardSubject(m.subject), body, m.threadId);
    try {
      if (listedFiles(m.headers).length > 0) await this.store.files?.copyToDraft(messageId, draftId);
    } catch (error) {
      await this.deleteDraft(draftId);
      throw error;
    }
    return this.sendDraft(draftId);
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
