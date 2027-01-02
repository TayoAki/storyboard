import type { Message, MessageAttachment } from "@app/core";
import type { MailChangePage } from "./changes";
import { historyId, readHistory } from "./composio-changes";
import { readMessageFile, replaceDraftFiles, uploadFile } from "./composio-files";
import { inTrash, sizeAndFiles, summarizeThread, VIEW_QUERY } from "./composio-threads";
import { htmlBody, isMissing, labelIdsOf, sendAsList, sentId, STATE_LABELS, toDraft, toMessage, draftBody } from "./composio-parse";
import type { AttachmentContent, DraftFilesInput } from "./files";
import { gmailExclusions, gmailTerms } from "./filter";
import {
  applyStateInverse, DraftNotFound, outOfTrash, pageLimit,
  type Draft, type Inverse, type ListThreadsInput, type MailLabel, type MailProvider, type SaveDraftInput, type SaveDraftResult,
  type SendAsAddress, type ThreadDetail, type ThreadPage, type ThreadSummary, type ReadThreadOptions,
} from "./provider";

export { verifyComposioWebhook } from "./composio-parse";

/**
 * Gmail through Composio's REST API (v3.1).
 *
 * STATUS: written against Composio's published docs (tool slugs and their
 * input parameters, the execute endpoint, the webhook signature) but NOT yet
 * run against a live Composio project. The docs describe every tool's output
 * only as "data", so response shapes here are assumptions read defensively,
 * with Gmail's own field names as the fallback. Expect to adjust
 * `composio-parse.ts` and the `data.…` reads below after the first real call.
 * The unit tests stub `fetch`; they prove the requests match the docs and the
 * parsing matches the assumed shapes, nothing more.
 */
const BASE = "https://backend.composio.dev/api/v3.1";

const reSubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

export class ComposioGmailProvider implements MailProvider {
  /** Label name -> id, and id -> name, loaded once per provider from GMAIL_LIST_LABELS. */
  private labelCache: { byName: Map<string, string>; byId: Map<string, { name: string; type: string }> } | null = null;

  constructor(private opts: { apiKey: string; userId: string; connectedAccountId: string; ownerEmail: string }) {}

  private async exec(tool: string, args: Record<string, unknown>): Promise<any> {
    const response = await fetch(`${BASE}/tools/execute/${tool}`, {
      method: "POST",
      headers: { "x-api-key": this.opts.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ user_id: this.opts.userId, connected_account_id: this.opts.connectedAccountId, arguments: args }),
    });
    const json: any = await response.json().catch(() => ({}));
    if (!response.ok || json.successful === false) {
      throw new Error(`Composio ${tool} failed: ${json.error?.message ?? json.error ?? response.status}`);
    }
    return json.data ?? {};
  }

  // ---- labels -------------------------------------------------------------

  private async labelMaps() {
    if (!this.labelCache) {
      const data = await this.exec("GMAIL_LIST_LABELS", {});
      const labels: any[] = data.labels ?? data.response_data?.labels ?? [];
      const cache = { byName: new Map<string, string>(), byId: new Map<string, { name: string; type: string }>() };
      for (const label of labels) {
        if (!label?.id || !label?.name) continue;
        cache.byName.set(String(label.name), String(label.id));
        cache.byId.set(String(label.id), { name: String(label.name), type: String(label.type ?? "user").toLowerCase() });
      }
      this.labelCache = cache;
    }
    return this.labelCache;
  }

  /** The id of a label by name, without creating it. */
  private async existingLabelId(name: string): Promise<string | null> {
    return (await this.labelMaps()).byName.get(name) ?? null;
  }

  private async labelId(name: string): Promise<string> {
    const existing = await this.existingLabelId(name);
    if (existing) return existing;
    const data = await this.exec("GMAIL_CREATE_LABEL", { label_name: name });
    const id: string | undefined = data.id ?? data.label?.id ?? data.response_data?.id;
    if (!id) throw new Error(`Could not resolve Gmail label "${name}"`);
    this.labelCache?.byName.set(name, id);
    this.labelCache?.byId.set(id, { name, type: "user" });
    return id;
  }

  async listLabels(): Promise<MailLabel[]> {
    const { byId } = await this.labelMaps();
    return [...byId.entries()]
      .filter(([id]) => !STATE_LABELS.has(id))
      .map(([, label]) => ({ name: label.name, type: label.type === "system" ? ("system" as const) : ("user" as const) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---- reads --------------------------------------------------------------

  /** Messages carry label ids; the names are looked up only when a message has a non-state label. */
  private async toMessages(items: any[]): Promise<Message[]> {
    const needsNames = items.some((item) => (labelIdsOf(item) ?? []).some((id) => !STATE_LABELS.has(id)));
    const byId = needsNames ? (await this.labelMaps()).byId : null;
    return items.map((item) => toMessage(item, this.opts.ownerEmail, (id) => byId?.get(id)?.name ?? id));
  }

  async getMessage(id: string): Promise<Message> {
    const data = await this.exec("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: id, format: "full" });
    return (await this.toMessages([data]))[0]!;
  }

  /** Read-only listing through GMAIL_FETCH_EMAILS with `ids_only`, following `nextPageToken`. */
  async listRecentMessageIds(limit: number): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    // Gmail lists newest first. At most 500 per page; a small page cap bounds a misbehaving token loop.
    for (let page = 0; page < 10 && ids.length < limit; page++) {
      const data = await this.exec("GMAIL_FETCH_EMAILS", {
        query: "-in:sent -in:drafts -in:chats",
        max_results: Math.min(500, limit - ids.length),
        ids_only: true,
        include_payload: false,
        verbose: false,
        ...(pageToken ? { page_token: pageToken } : {}),
      });
      const messages: any[] = data.messages ?? data.response_data?.messages ?? [];
      for (const message of messages) {
        const id = message?.messageId ?? message?.id;
        if (id && !ids.includes(String(id))) ids.push(String(id));
      }
      pageToken = data.nextPageToken || data.response_data?.nextPageToken || undefined;
      if (!pageToken || messages.length === 0) break;
    }
    return ids.slice(0, limit);
  }

  /** Every message of a thread (drafts included), oldest first, as Composio returned them. */
  private async threadItems(threadId: string): Promise<any[]> {
    const items: any[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const data = await this.exec("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", { thread_id: threadId, ...(pageToken ? { page_token: pageToken } : {}) });
      items.push(...((data.messages ?? data.response_data?.messages ?? []) as any[]));
      pageToken = data.nextPageToken || data.response_data?.nextPageToken || undefined;
      if (!pageToken) break;
    }
    return items;
  }

  /**
   * GMAIL_LIST_THREADS with `verbose` so each thread comes with its messages;
   * a thread that arrives without them is fetched on its own. The cursor is
   * Gmail's page token. For "archived", threads that still have a message in
   * the inbox are dropped after the fact, so a page can be shorter than `limit`.
   */
  async listThreads(input: ListThreadsInput): Promise<ThreadPage> {
    const terms = [VIEW_QUERY[input.view]];
    if (input.label) terms.push(`label:"${input.label.replace(/"/g, "")}"`);
    if (input.query?.trim()) terms.push(input.query.trim());
    if (input.filter) terms.push(...gmailTerms(input.filter));
    if (input.exclude) terms.push(...gmailExclusions(input.exclude));
    const data = await this.exec("GMAIL_LIST_THREADS", {
      query: terms.filter(Boolean).join(" "),
      max_results: pageLimit(input.limit),
      verbose: true,
      ...(input.cursor ? { page_token: input.cursor } : {}),
    });
    const listed: any[] = data.threads ?? data.response_data?.threads ?? [];
    const threads: ThreadSummary[] = [];
    for (const thread of listed) {
      const threadId = String(thread?.id ?? thread?.threadId ?? "");
      if (!threadId) continue;
      const items = (Array.isArray(thread.messages) ? (thread.messages as any[]) : await this.threadItems(threadId)).filter((item) => inTrash(item) === (input.view === "trash"));
      if (items.length === 0) continue;
      const messages = await this.toMessages(items);
      const draftIds = new Set(items.filter((item) => labelIdsOf(item)?.includes("DRAFT")).map((item) => String(item.messageId ?? item.id)));
      if (input.view === "archived" && items.some((item) => labelIdsOf(item)?.includes("INBOX"))) continue;
      threads.push({
        ...summarizeThread(this.opts.ownerEmail, threadId, messages, draftIds, String(thread.snippet ?? "")),
        ...sizeAndFiles(items, messages),
      });
    }
    return { threads, nextCursor: data.nextPageToken || data.response_data?.nextPageToken || null };
  }

  /** Draft ids are not on thread messages, so they are matched through GMAIL_LIST_DRAFTS, only when the thread has a draft. */
  private async draftsOnThread(threadId: string): Promise<Draft[]> {
    const drafts: Draft[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const data = await this.exec("GMAIL_LIST_DRAFTS", { max_results: 100, verbose: false, ...(pageToken ? { page_token: pageToken } : {}) });
      for (const entry of (data.drafts ?? data.response_data?.drafts ?? []) as any[]) {
        const onThread = String(entry?.message?.threadId ?? entry?.message?.thread_id ?? entry?.threadId ?? "") === threadId;
        const draft = onThread && entry?.id ? await this.getDraft(String(entry.id)) : null;
        if (draft) drafts.push({ ...draft, threadId });
      }
      pageToken = data.nextPageToken || data.response_data?.nextPageToken || undefined;
      if (!pageToken) break;
    }
    return drafts.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
  }

  async getThread(threadId: string, options?: ReadThreadOptions): Promise<ThreadDetail> {
    const items = outOfTrash(await this.threadItems(threadId), inTrash, options);
    if (items.length === 0) throw new Error(`Thread ${threadId} not found`);
    const isDraft = (item: any) => labelIdsOf(item)?.includes("DRAFT") === true;
    const messages = (await this.toMessages(items.filter((item) => !isDraft(item)))).sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    const first = messages[0] ?? (await this.toMessages(items))[0]!;
    return { threadId, subject: first.subject, messages, drafts: items.some(isDraft) ? await this.draftsOnThread(threadId) : [] };
  }

  async getDraft(draftId: string): Promise<Draft | null> {
    try {
      return toDraft(await this.exec("GMAIL_GET_DRAFT", { draft_id: draftId, format: "full" }));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  // ---- reversible writes --------------------------------------------------

  private modify(messageId: string, add: string[], remove: string[]) {
    return this.exec("GMAIL_ADD_LABEL_TO_EMAIL", {
      message_id: messageId,
      ...(add.length ? { add_label_ids: add } : {}),
      ...(remove.length ? { remove_label_ids: remove } : {}),
    });
  }

  private labelsNow = async (messageId: string) => labelIdsOf(await this.exec("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: messageId, format: "minimal" }));
  /**
   * Add or remove one label id and return `inverse`, or null when the message
   * was already in that state. The current labels are read first (one extra
   * call) so that undo never touches something this change did not do. If the
   * read does not report labels, the change is made and the inverse returned.
   */
  private async change(messageId: string, labelId: string, direction: "add" | "remove", inverse: Inverse): Promise<Inverse | null> {
    const current = await this.labelsNow(messageId);
    if (current && current.includes(labelId) === (direction === "add")) return null;
    await this.modify(messageId, direction === "add" ? [labelId] : [], direction === "remove" ? [labelId] : []);
    return inverse;
  }

  async addLabel(messageId: string, label: string) {
    return this.change(messageId, await this.labelId(label), "add", { op: "remove_label", messageId, label });
  }
  async removeLabel(messageId: string, label: string) {
    const id = await this.existingLabelId(label);
    // A label that does not exist is on no message: nothing to remove, and it is not created just to find that out.
    return id ? this.change(messageId, id, "remove", { op: "add_label", messageId, label }) : null;
  }
  archive(messageId: string) {
    return this.change(messageId, "INBOX", "remove", { op: "unarchive", messageId });
  }
  unarchive(messageId: string) {
    return this.change(messageId, "INBOX", "add", { op: "archive", messageId });
  }
  markRead(messageId: string) {
    return this.change(messageId, "UNREAD", "remove", { op: "mark_unread", messageId });
  }
  markUnread(messageId: string) {
    return this.change(messageId, "UNREAD", "add", { op: "mark_read", messageId });
  }
  star(messageId: string) {
    return this.change(messageId, "STARRED", "add", { op: "unstar", messageId });
  }
  unstar(messageId: string) {
    return this.change(messageId, "STARRED", "remove", { op: "star", messageId });
  }

  /** Thrown away, an email is out of the inbox too: the way back says whether it was there. */
  async trash(messageId: string): Promise<Inverse | null> {
    const current = await this.labelsNow(messageId);
    if (current?.includes("TRASH")) return null;
    await this.modify(messageId, ["TRASH"], ["INBOX"]);
    return { op: "untrash", messageId, to: !current || current.includes("INBOX") ? "inbox" : "archive" };
  }
  async untrash(messageId: string, to?: string): Promise<Inverse | null> {
    const current = await this.labelsNow(messageId);
    if (current && !current.includes("TRASH")) return null;
    await this.modify(messageId, to === "inbox" || (!to && !current?.includes("SENT")) ? ["INBOX"] : [], ["TRASH"]);
    return { op: "trash", messageId };
  }
  async markSpam(messageId: string): Promise<Inverse | null> {
    const current = await this.labelsNow(messageId);
    if (current?.includes("SPAM")) return null;
    await this.modify(messageId, ["SPAM"], ["INBOX"]);
    return { op: "unmark_spam", messageId };
  }
  async unmarkSpam(messageId: string): Promise<Inverse | null> {
    await this.modify(messageId, ["INBOX"], ["SPAM"]);
    return null;
  }

  // ---- drafts -------------------------------------------------------------

  async createDraft(messageId: string, body: string) {
    const original = await this.getMessage(messageId);
    const { draftId } = await this.saveDraft({ threadId: original.threadId, to: [original.from.email], subject: reSubject(original.subject), body });
    return { draftId, inverse: { op: "delete_draft", draftId } as Inverse };
  }

  /**
   * `include_signature: false` throughout: per the reference these tools add
   * the signature kept in Gmail unless told not to, and what goes out has to
   * be exactly what the person saw. Sending a draft as another address is not
   * in the reference for the draft tools, so it is refused, never ignored.
   */
  async saveDraft(input: SaveDraftInput): Promise<SaveDraftResult> {
    if (input.from && input.from.email.trim().toLowerCase() !== this.opts.ownerEmail.toLowerCase()) throw new Error(`This mailbox may not send as ${input.from.email}`);
    const to = [...new Set(input.to.map((address) => address.trim()).filter(Boolean))];
    if (to.length === 0) throw new Error("A draft needs at least one recipient");
    const recipients = {
      recipient_email: to[0],
      ...(to.length > 1 ? { extra_recipients: to.slice(1) } : {}),
      ...(input.cc?.length ? { cc: input.cc } : {}),
    };
    if (input.draftId) {
      try {
        await this.exec("GMAIL_UPDATE_DRAFT", { draft_id: input.draftId, ...recipients, subject: input.subject, ...draftBody(input.body), include_signature: false });
      } catch (error) {
        throw isMissing(error) ? new DraftNotFound(input.draftId) : error;
      }
      return { draftId: input.draftId, created: false, inverse: null };
    }
    const threadId = input.threadId ?? (input.inReplyToMessageId ? (await this.getMessage(input.inReplyToMessageId)).threadId : undefined);
    const data = await this.exec("GMAIL_CREATE_EMAIL_DRAFT", {
      ...recipients,
      ...draftBody(input.body),
      include_signature: false,
      // Per the docs, a subject on a threaded draft starts a NEW thread, so on a reply the thread's own subject is kept.
      ...(threadId ? { thread_id: threadId } : { subject: input.subject }),
    });
    const draftId: string | undefined = data.id ?? data.draft?.id ?? data.response_data?.id;
    if (!draftId) throw new Error("Composio did not return a draft id");
    return { draftId: String(draftId), created: true, inverse: { op: "delete_draft", draftId: String(draftId) } };
  }

  async deleteDraft(draftId: string): Promise<void> {
    try {
      await this.exec("GMAIL_DELETE_DRAFT", { draft_id: draftId });
    } catch (error) {
      if (!isMissing(error)) throw error; // already deleted, or already sent
    }
  }

  // ---- attachments and history (composio-files.ts, composio-changes.ts) -------

  private call = (tool: string, args: Record<string, unknown>) => this.exec(tool, args);

  readAttachment(messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent> {
    return readMessageFile(this.call, messageId, attachmentId, maxBytes);
  }
  async readHtml(messageId: string): Promise<string | null> {
    return htmlBody((await this.exec("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: messageId, format: "full" })).payload);
  }
  /** Only the mailbox's own address, whatever aliases Gmail lists: see `saveDraft`. Its name comes from Gmail. */
  async listSendAs(): Promise<SendAsAddress[]> {
    const own = this.opts.ownerEmail.toLowerCase();
    const found = sendAsList(await this.exec("GMAIL_LIST_SEND_AS", { user_id: "me" })).find((entry) => entry.email === own);
    return [{ email: own, ...(found?.name ? { name: found.name } : {}), primary: true }];
  }
  setDraftFiles(draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]> {
    return replaceDraftFiles(this.call, (file) => uploadFile(BASE, this.opts.apiKey, "GMAIL_UPDATE_DRAFT", file), draftId, files);
  }
  async changePosition(): Promise<string> {
    const id = historyId(await this.exec("GMAIL_GET_PROFILE", { user_id: "me" }));
    if (!id) throw new Error("Gmail did not say where its history stands");
    return id;
  }
  listChanges({ since, limit = 500 }: { since: string; limit?: number }): Promise<MailChangePage> {
    return readHistory(this.call, async () => (await this.labelMaps()).byId, since, limit);
  }

  // ---- outbound -----------------------------------------------------------

  async send(input: { to: string; subject: string; body: string }) {
    return { messageId: sentId(await this.exec("GMAIL_SEND_EMAIL", { recipient_email: input.to, subject: input.subject, body: input.body, include_signature: false })) };
  }
  /** Gmail's tools take no headers of our own, so `automatic` cannot be marked there. */
  async reply(messageId: string, body: string, _options: { automatic?: boolean } = {}) {
    const original = await this.getMessage(messageId);
    return { messageId: sentId(await this.exec("GMAIL_REPLY_TO_THREAD", { thread_id: original.threadId, message_body: body, recipient_email: original.from.email, include_signature: false })) };
  }
  /** Per the reference the original's parts are copied, attachments included, and `additional_text` goes above them. */
  async forward(messageId: string, to: string, options: { note?: string } = {}) {
    const note = options.note?.trim();
    return { messageId: sentId(await this.exec("GMAIL_FORWARD_MESSAGE", { message_id: messageId, recipients: [to], include_signature: false, ...(note ? { additional_text: note } : {}) })) };
  }
  async sendDraft(draftId: string) {
    try {
      return { messageId: sentId(await this.exec("GMAIL_SEND_DRAFT", { draft_id: draftId })) };
    } catch (error) {
      throw isMissing(error) ? new DraftNotFound(draftId) : error;
    }
  }

  async applyInverse(inverse: Inverse): Promise<void> {
    if (inverse.op === "delete_draft") return this.deleteDraft(inverse.draftId);
    return applyStateInverse(this, inverse);
  }
}
