import type { Message, MessageAttachment } from "@app/core";
import { isPosition, type MailChangePage } from "./changes";
import type { AttachmentContent, DraftFilesInput } from "./files";
import { makeDraft, readDraft, readOutlookFile, sendMade, setOutlookFiles, withNote } from "./outlook-drafts";
import { Graph, GraphError, isGone, messagePath, nextPage } from "./outlook-graph";
import { categoriesOf, FOLDER_NAMES, folderOf, FULL_QUERY, isStarred, outlookBody, toOutlookDraft, toOutlookMessage, toRecipients, type FolderName, type Folders } from "./outlook-parse";
import { listOutlookThreads, readConversation } from "./outlook-threads";
import {
  applyStateInverse, DraftNotFound,
  type Draft, type Inverse, type ListThreadsInput, type MailLabel, type MailProvider, type SaveDraftInput, type SaveDraftResult, type SendAsAddress, type ThreadDetail, type ThreadPage, type ReadThreadOptions,
} from "./provider";

/** Re-read a little before the last look, so a change of that very moment is not missed. */
const OVERLAP_MS = 5_000;
const STATE = { $select: "id,parentFolderId,isDraft,isRead,flag,categories,from" };

/**
 * Outlook and Microsoft 365, through Composio (see outlook-graph.ts).
 *
 * How it differs from Gmail:
 * - A label is an Outlook category. Archiving moves the email to the Archive
 *   folder; starring is Outlook's flag.
 * - Outlook does not say who did what to an email, only how it is now. So the
 *   app does not learn from what a person sorts in Outlook itself.
 */
export class ComposioOutlookProvider implements MailProvider {
  private graph: Graph;
  private owner: string;
  private folderIds: Promise<Folders> | null = null;
  private known: Set<string> | null = null;

  constructor(opts: { apiKey: string; userId: string; connectedAccountId: string; ownerEmail: string; waitMs?: number }) {
    this.graph = new Graph(opts);
    this.owner = opts.ownerEmail.toLowerCase();
  }

  /** Which folder is which, asked once. One a mailbox does not have is left out. */
  private folders(): Promise<Folders> {
    this.folderIds ??= this.graph.all(FOLDER_NAMES.map((name) => ({ path: `/me/mailFolders/${name}`, query: { $select: "id" } }))).then((answers) => {
      const folders: Folders = new Map();
      for (const [index, answer] of answers.entries()) {
        if (answer?.id) folders.set(String(answer.id), FOLDER_NAMES[index]!);
        // Without these it cannot be told what was received, sent or thrown away.
        else if (FOLDER_NAMES[index] !== "archive") throw answer instanceof Error ? answer : new Error("Outlook did not say which folder is which");
      }
      return folders;
    }).catch((error) => { this.folderIds = null; throw error; });
    return this.folderIds;
  }

  // ---- reads --------------------------------------------------------------

  async getMessage(id: string): Promise<Message> {
    const [data, folders] = await Promise.all([this.graph.get(messagePath(id), FULL_QUERY), this.folders()]);
    return toOutlookMessage(data, this.owner, folders);
  }

  async listRecentMessageIds(limit: number): Promise<string[]> {
    const folders = await this.folders();
    const ids: string[] = [];
    let request: ReturnType<typeof nextPage> = { path: "/me/messages", query: { $select: "id,parentFolderId,isDraft", $orderby: "receivedDateTime desc", $top: String(Math.min(200, Math.max(25, limit))) } };
    for (let page = 0; page < 10 && request && ids.length < limit; page++) {
      const data = await this.graph.get(request.path, request.query);
      for (const item of data.value ?? []) {
        const folder = folderOf(item, folders);
        if (item.isDraft !== true && (folder === null || folder === "inbox" || folder === "archive")) ids.push(String(item.id));
      }
      request = nextPage(data);
    }
    return ids.slice(0, limit);
  }

  async listThreads(input: ListThreadsInput): Promise<ThreadPage> {
    return listOutlookThreads({ graph: this.graph, owner: this.owner, folders: await this.folders() }, input);
  }

  async getThread(threadId: string, options?: ReadThreadOptions): Promise<ThreadDetail> {
    const folders = await this.folders();
    const items = await readConversation(this.graph, folders, threadId, FULL_QUERY, options);
    if (items.length === 0) throw new Error(`Thread ${threadId} not found`);
    const messages = items.filter((item) => item.isDraft !== true).map((item) => toOutlookMessage(item, this.owner, folders));
    return { threadId, subject: messages[0]?.subject ?? String(items[0].subject ?? ""), messages, drafts: items.filter((item) => item.isDraft === true).map(toOutlookDraft) };
  }

  async listLabels(): Promise<MailLabel[]> {
    const categories = await this.categories();
    return [...categories].map((name) => ({ name, type: "user" as const })).sort((a, b) => a.name.localeCompare(b.name));
  }
  private async categories(): Promise<Set<string>> {
    this.known ??= new Set(((await this.graph.get("/me/outlook/masterCategories")).value ?? []).map((entry: any) => String(entry.displayName ?? "")).filter(Boolean));
    return this.known!;
  }

  async getDraft(draftId: string): Promise<Draft | null> {
    const data = await readDraft(this.graph, await this.folders(), draftId);
    return data && toOutlookDraft(data);
  }

  async readHtml(messageId: string): Promise<string | null> {
    const { body } = await this.graph.get(messagePath(messageId), { $select: "id,body" });
    return String(body?.contentType ?? "").toLowerCase() === "html" && body.content ? String(body.content) : null;
  }
  readAttachment(messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent> {
    return readOutlookFile(this.graph, messageId, attachmentId, maxBytes);
  }
  /** Only the mailbox's own address: Graph does not list others it may send as. */
  async listSendAs(): Promise<SendAsAddress[]> {
    const name = String((await this.graph.get("/me", { $select: "displayName" })).displayName ?? "").trim();
    return [{ email: this.owner, ...(name ? { name } : {}), primary: true }];
  }

  /** Here a position is a moment, in milliseconds. */
  async changePosition(): Promise<string> {
    return String(Date.now());
  }
  /** Which emails are read or not among those that changed. Outlook does not say more: see the class. */
  async listChanges({ since, limit = 500 }: { since: string; limit?: number }): Promise<MailChangePage> {
    const from = isPosition(since) ? Math.min(Number(since), Date.now()) : Date.now();
    const now = Date.now();
    const top = Math.min(500, Math.max(1, limit));
    const data = await this.graph.get("/me/messages", {
      $select: "id,isRead,isDraft,lastModifiedDateTime", $filter: `lastModifiedDateTime ge ${new Date(from - OVERLAP_MS).toISOString()}`, $orderby: "lastModifiedDateTime asc", $top: String(top),
    });
    const items: any[] = data.value ?? [];
    const last = Date.parse(String(items[items.length - 1]?.lastModifiedDateTime ?? "")) || 0;
    // A full page means there may be more, from its last change on. Without getting any further, the rest is let go.
    const more = items.length >= top && last - OVERLAP_MS > from;
    return { changes: [], reads: items.filter((item) => item.isDraft !== true).map((item) => ({ messageId: String(item.id), read: item.isRead !== false })), position: String(more ? last : Math.max(now, from)), more };
  }

  // ---- reversible writes --------------------------------------------------

  private state(messageId: string): Promise<any> {
    return this.graph.get(messagePath(messageId), STATE);
  }
  private patch(messageId: string, body: unknown): Promise<unknown> {
    return this.graph.call("PATCH", messagePath(messageId), { body });
  }
  private move(messageId: string, to: FolderName | (string & {})): Promise<unknown> {
    return this.graph.call("POST", `${messagePath(messageId)}/move`, { body: { destinationId: to } });
  }

  async addLabel(messageId: string, label: string): Promise<Inverse | null> {
    const current = categoriesOf(await this.state(messageId));
    // To Outlook "Receipts" and "receipts" are one category.
    if (current.some((name) => name.toLowerCase() === label.toLowerCase())) return null;
    await this.ensureCategory(label);
    await this.patch(messageId, { categories: [...current, label] });
    return { op: "remove_label", messageId, label };
  }
  /** Put a new category on the person's own list, so that it has a colour and can be picked. The email gets it either way. */
  private async ensureCategory(label: string): Promise<void> {
    try {
      const known = await this.categories();
      if ([...known].some((name) => name.toLowerCase() === label.toLowerCase())) return;
      await this.graph.call("POST", "/me/outlook/masterCategories", { body: { displayName: label, color: "none" } });
      known.add(label);
    } catch (error) {
      if (!(error instanceof GraphError)) throw error;
    }
  }
  async removeLabel(messageId: string, label: string): Promise<Inverse | null> {
    const current = categoriesOf(await this.state(messageId));
    const left = current.filter((name) => name.toLowerCase() !== label.toLowerCase());
    if (left.length === current.length) return null;
    await this.patch(messageId, { categories: left });
    return { op: "add_label", messageId, label };
  }
  private async folder(messageId: string): Promise<FolderName | null> {
    const [data, folders] = await Promise.all([this.state(messageId), this.folders()]);
    return folderOf(data, folders);
  }
  /** Only out of the inbox: an email the person filed in a folder of their own stays there. */
  async archive(messageId: string): Promise<Inverse | null> {
    if ((await this.folder(messageId)) !== "inbox") return null;
    await this.move(messageId, "archive");
    return { op: "unarchive", messageId };
  }
  async unarchive(messageId: string): Promise<Inverse | null> {
    if ((await this.folder(messageId)) === "inbox") return null;
    await this.move(messageId, "inbox");
    return { op: "archive", messageId };
  }
  private async setRead(messageId: string, read: boolean): Promise<Inverse | null> {
    if (((await this.state(messageId)).isRead !== false) === read) return null;
    await this.patch(messageId, { isRead: read });
    return { op: read ? "mark_unread" : "mark_read", messageId };
  }
  markRead(messageId: string) {
    return this.setRead(messageId, true);
  }
  markUnread(messageId: string) {
    return this.setRead(messageId, false);
  }
  private async setStar(messageId: string, on: boolean): Promise<Inverse | null> {
    if (isStarred(await this.state(messageId)) === on) return null;
    await this.patch(messageId, { flag: { flagStatus: on ? "flagged" : "notFlagged" } });
    return { op: on ? "unstar" : "star", messageId };
  }
  star(messageId: string) {
    return this.setStar(messageId, true);
  }
  unstar(messageId: string) {
    return this.setStar(messageId, false);
  }
  /** The way back names the very folder it was in, one of the person's own included. */
  async trash(messageId: string): Promise<Inverse | null> {
    const [data, folders] = await Promise.all([this.state(messageId), this.folders()]);
    if (folderOf(data, folders) === "deleteditems") return null;
    await this.move(messageId, "deleteditems");
    return { op: "untrash", messageId, to: String(data.parentFolderId ?? "inbox") };
  }
  async untrash(messageId: string, to?: string): Promise<Inverse | null> {
    const [data, folders] = await Promise.all([this.state(messageId), this.folders()]);
    if (folderOf(data, folders) !== "deleteditems") return null;
    await this.move(messageId, to || (String(data.from?.emailAddress?.address ?? "").toLowerCase() === this.owner ? "sentitems" : "inbox"));
    return { op: "trash", messageId };
  }
  async markSpam(messageId: string): Promise<Inverse | null> {
    if ((await this.folder(messageId)) === "junkemail") return null;
    await this.move(messageId, "junkemail");
    return { op: "unmark_spam", messageId };
  }
  async unmarkSpam(messageId: string): Promise<Inverse | null> {
    if ((await this.folder(messageId)) !== "inbox") await this.move(messageId, "inbox");
    return null;
  }

  // ---- drafts -------------------------------------------------------------

  async createDraft(messageId: string, body: string): Promise<{ draftId: string; inverse: Inverse }> {
    const original = await this.getMessage(messageId);
    const draftId = await makeDraft(this.graph, { answers: original.id, to: [original.from.email], subject: original.subject, body });
    return { draftId, inverse: { op: "delete_draft", draftId } };
  }

  async saveDraft(input: SaveDraftInput): Promise<SaveDraftResult> {
    if (input.from && input.from.email.trim().toLowerCase() !== this.owner) throw new Error(`This mailbox may not send as ${input.from.email}`);
    const to = [...new Set(input.to.map((address) => address.trim()).filter(Boolean))];
    if (to.length === 0) throw new Error("A draft needs at least one recipient");
    if (input.draftId) {
      // A sent draft keeps its id, so look first: what was sent must never be written over.
      if (!(await readDraft(this.graph, await this.folders(), input.draftId))) throw new DraftNotFound(input.draftId);
      await this.patch(input.draftId, { toRecipients: toRecipients(to), ccRecipients: toRecipients(input.cc ?? []), subject: input.subject, body: outlookBody(input.body) })
        .catch((error) => { throw isGone(error) ? new DraftNotFound(input.draftId!) : error; });
      return { draftId: input.draftId, created: false, inverse: null };
    }
    const answers = input.inReplyToMessageId ?? (input.threadId ? ((await this.getThread(input.threadId)).messages.at(-1)?.id ?? null) : null);
    const draftId = await makeDraft(this.graph, { answers, to, cc: input.cc, subject: input.subject, body: input.body });
    return { draftId, created: true, inverse: { op: "delete_draft", draftId } };
  }

  async deleteDraft(draftId: string): Promise<void> {
    // Only while it is a draft: after sending, the same id is the sent email.
    if (!(await readDraft(this.graph, await this.folders(), draftId))) return;
    await this.graph.call("DELETE", messagePath(draftId)).catch((error) => { if (!isGone(error)) throw error; });
  }
  async setDraftFiles(draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]> {
    return setOutlookFiles(this.graph, await this.folders(), draftId, files);
  }

  // ---- outbound -----------------------------------------------------------

  async send(input: { to: string; subject: string; body: string }): Promise<{ messageId: string }> {
    return sendMade(this.graph, await makeDraft(this.graph, { answers: null, to: [input.to], subject: input.subject, body: input.body }));
  }
  async reply(messageId: string, body: string, options: { automatic?: boolean } = {}): Promise<{ messageId: string }> {
    const { draftId } = await this.createDraft(messageId, body);
    // The one such mark Graph lets an app set. The reply goes out without it if Outlook will not have it.
    if (options.automatic) await this.patch(draftId, { internetMessageHeaders: [{ name: "x-auto-response-suppress", value: "All" }] }).catch((error) => { if (!(error instanceof GraphError)) throw error; });
    return sendMade(this.graph, draftId);
  }
  async forward(messageId: string, to: string, options: { note?: string } = {}): Promise<{ messageId: string }> {
    const made = await this.graph.call("POST", `${messagePath(messageId)}/createForward`, { body: { toRecipients: toRecipients([to]) } });
    if (!made.id) throw new Error("Outlook did not return a draft");
    const note = options.note?.trim();
    if (note) {
      const body = made.body ?? (await this.graph.get(messagePath(String(made.id)), { $select: "id,body" })).body;
      await this.patch(String(made.id), { body: withNote(body, note) });
    }
    return sendMade(this.graph, String(made.id));
  }
  async sendDraft(draftId: string): Promise<{ messageId: string }> {
    if (!(await readDraft(this.graph, await this.folders(), draftId))) throw new DraftNotFound(draftId);
    await this.graph.call("POST", `${messagePath(draftId)}/send`).catch((error) => { throw isGone(error) ? new DraftNotFound(draftId) : error; });
    return { messageId: draftId };
  }

  async applyInverse(inverse: Inverse): Promise<void> {
    if (inverse.op === "delete_draft") return this.deleteDraft(inverse.draftId);
    return applyStateInverse(this, inverse);
  }
}
