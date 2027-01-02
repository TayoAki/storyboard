import type { MailChange, MailChangeOp } from "./changes";
import type { AttachmentContent, OutgoingFile } from "./files";
import { SANDBOX_FILES_HEADER, type SandboxFiles, type SandboxHistory, type SandboxMessage, type SandboxPatch, type SandboxStore } from "./sandbox";

/** What a change to a message means for the mailbox's history. The Postgres sandbox does the same in a trigger. The trash is left out, as it is for Gmail. */
export function changesBetween(before: SandboxMessage, after: SandboxMessage): { op: MailChangeOp; label?: string }[] {
  const changes: { op: MailChangeOp; label?: string }[] = [];
  for (const label of before.labels) if (!after.labels.includes(label)) changes.push({ op: "remove_label", label });
  for (const label of after.labels) if (!before.labels.includes(label)) changes.push({ op: "add_label", label });
  if (before.archived !== after.archived) changes.push({ op: after.archived ? "archive" : "unarchive" });
  if (Boolean(before.spam) !== Boolean(after.spam)) changes.push({ op: after.spam ? "mark_spam" : "unmark_spam" });
  return changes;
}

/** The sandbox mailbox held in memory, for tests. */
export class MemorySandboxStore implements SandboxStore {
  messages = new Map<string, SandboxMessage>();
  private log: MailChange[] = [];
  private content = new Map<string, AttachmentContent>();
  private newest = 0;

  async get(id: string) {
    return this.messages.get(id) ?? null;
  }
  async insert(message: SandboxMessage) {
    this.messages.set(message.id, message);
  }
  async update(id: string, patch: SandboxPatch) {
    const current = this.messages.get(id);
    if (!current) return;
    const next = { ...current, ...patch };
    this.messages.set(id, next);
    for (const change of changesBetween(current, next)) this.log.push({ ...change, position: String(++this.newest), messageId: id, threadId: next.threadId, at: new Date() });
  }
  async remove(id: string) {
    this.messages.delete(id);
  }
  async listRecentInbound(limit: number) {
    return [...this.messages.values()]
      .filter((message) => message.kind === "inbound" && !message.trashed)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, Math.max(0, limit))
      .map((message) => message.id);
  }
  async listAll() {
    return [...this.messages.values()];
  }
  async listThread(threadId: string) {
    return [...this.messages.values()].filter((message) => message.threadId === threadId);
  }

  /** Put files on any message, as a delivery would. */
  attach(messageId: string, files: OutgoingFile[]) {
    const message = this.messages.get(messageId)!;
    const listed = JSON.parse(message.headers?.[SANDBOX_FILES_HEADER] ?? "[]") as { id: string }[];
    for (const { content, ...file } of files) {
      if (listed.some((entry) => entry.id === file.id)) continue;
      listed.push({ ...file, size: content.length } as { id: string });
      this.content.set(`${messageId}/${file.id}`, { ...file, size: content.length, content });
    }
    this.messages.set(messageId, { ...message, headers: { ...message.headers, [SANDBOX_FILES_HEADER]: JSON.stringify(listed) } });
  }

  /** HTML versions, by message id. */
  htmlOf = new Map<string, string>();
  html = async (messageId: string) => this.htmlOf.get(messageId) ?? null;

  files: SandboxFiles = {
    copyToDraft: async (messageId, draftId) => {
      const listed = JSON.parse(this.messages.get(messageId)?.headers?.[SANDBOX_FILES_HEADER] ?? "[]") as { id: string }[];
      this.attach(draftId, listed.flatMap((file) => this.content.get(`${messageId}/${file.id}`) ?? []));
    },
    read: async (messageId, attachmentId) => this.content.get(`${messageId}/${attachmentId}`) ?? null,
    setOnDraft: async (draftId, keep, add) => {
      const draft = this.messages.get(draftId);
      if (draft?.kind !== "draft") return false;
      const listed = (JSON.parse(draft.headers?.[SANDBOX_FILES_HEADER] ?? "[]") as { id: string }[]).filter((file) => !keep || keep.includes(file.id) || add.some((next) => next.id === file.id));
      this.messages.set(draftId, { ...draft, headers: { ...draft.headers, [SANDBOX_FILES_HEADER]: JSON.stringify(listed) } });
      this.attach(draftId, add);
      return true;
    },
  };

  /** Drop the oldest entries, as a real provider does after a while. */
  forgetHistory(keep = 0) {
    this.log = keep > 0 ? this.log.slice(-keep) : [];
  }
  history: SandboxHistory = {
    range: async () => ({ newest: String(this.newest), oldest: this.newest === 0 ? "0" : (this.log[0]?.position ?? String(this.newest + 1)) }),
    after: async (since, limit) => this.log.filter((change) => BigInt(change.position) > BigInt(since)).slice(0, limit),
  };
}
