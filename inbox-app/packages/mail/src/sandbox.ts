import { randomUUID } from "node:crypto";
import type { Message } from "@app/core";
import type { Inverse, MailProvider } from "./provider";

export type SandboxMessage = {
  id: string;
  threadId: string;
  kind: "inbound" | "sent" | "draft";
  fromName: string | null;
  fromEmail: string;
  toEmail: string;
  subject: string;
  body: string;
  labels: string[];
  archived: boolean;
  isRead: boolean;
  starred: boolean;
  authPass: boolean;
  createdAt: Date;
};

/** Storage for the development mailbox. Implemented by @app/db; in-memory in tests. */
export interface SandboxStore {
  get(id: string): Promise<SandboxMessage | null>;
  insert(message: SandboxMessage): Promise<void>;
  update(id: string, patch: Partial<Pick<SandboxMessage, "labels" | "archived" | "isRead" | "starred">>): Promise<void>;
  remove(id: string): Promise<void>;
  /** Ids of received messages, newest first. */
  listRecentInbound(limit: number): Promise<string[]>;
}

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

  async getMessage(id: string): Promise<Message> {
    const m = await this.mustGet(id);
    return {
      id: m.id,
      threadId: m.threadId,
      from: { name: m.fromName ?? undefined, email: m.fromEmail },
      to: [m.toEmail],
      subject: m.subject,
      bodyText: m.body,
      receivedAt: m.createdAt,
      isOutbound: m.kind !== "inbound",
      authPass: m.authPass,
    };
  }

  listRecentMessageIds(limit: number): Promise<string[]> {
    return this.store.listRecentInbound(limit);
  }

  async addLabel(messageId: string, label: string): Promise<Inverse | null> {
    const m = await this.mustGet(messageId);
    if (m.labels.includes(label)) return null;
    await this.store.update(messageId, { labels: [...m.labels, label] });
    return { op: "remove_label", messageId, label };
  }

  async archive(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).archived) return null;
    await this.store.update(messageId, { archived: true });
    return { op: "unarchive", messageId };
  }

  async markRead(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).isRead) return null;
    await this.store.update(messageId, { isRead: true });
    return { op: "mark_unread", messageId };
  }

  async star(messageId: string): Promise<Inverse | null> {
    if ((await this.mustGet(messageId)).starred) return null;
    await this.store.update(messageId, { starred: true });
    return { op: "unstar", messageId };
  }

  private async write(kind: "sent" | "draft", to: string, subject: string, body: string, threadId: string): Promise<string> {
    const id = `sbx_${randomUUID()}`;
    await this.store.insert({
      id, threadId, kind, fromName: null, fromEmail: this.ownerEmail, toEmail: to, subject, body,
      labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
    });
    return id;
  }

  async createDraft(messageId: string, body: string) {
    const m = await this.mustGet(messageId);
    const draftId = await this.write("draft", m.fromEmail, reSubject(m.subject), body, m.threadId);
    return { draftId, inverse: { op: "delete_draft", draftId } as Inverse };
  }

  async send(input: { to: string; subject: string; body: string }) {
    return { messageId: await this.write("sent", input.to, input.subject, input.body, `sbx_t_${randomUUID()}`) };
  }

  async reply(messageId: string, body: string) {
    const m = await this.mustGet(messageId);
    return { messageId: await this.write("sent", m.fromEmail, reSubject(m.subject), body, m.threadId) };
  }

  async forward(messageId: string, to: string) {
    const m = await this.mustGet(messageId);
    return { messageId: await this.write("sent", to, `Fwd: ${m.subject}`, m.body, m.threadId) };
  }

  async applyInverse(inverse: Inverse): Promise<void> {
    switch (inverse.op) {
      case "remove_label": {
        const m = await this.mustGet(inverse.messageId);
        return this.store.update(inverse.messageId, { labels: m.labels.filter((label) => label !== inverse.label) });
      }
      case "unarchive":
        return this.store.update(inverse.messageId, { archived: false });
      case "mark_unread":
        return this.store.update(inverse.messageId, { isRead: false });
      case "unstar":
        return this.store.update(inverse.messageId, { starred: false });
      case "delete_draft": {
        const draft = await this.store.get(inverse.draftId);
        // A draft the user already sent is no longer a draft: leave it alone.
        if (draft?.kind === "draft") await this.store.remove(inverse.draftId);
        return;
      }
    }
  }
}

const reSubject = (subject: string) => (/^re:/i.test(subject) ? subject : `Re: ${subject}`);

export class MemorySandboxStore implements SandboxStore {
  messages = new Map<string, SandboxMessage>();
  async get(id: string) {
    return this.messages.get(id) ?? null;
  }
  async insert(message: SandboxMessage) {
    this.messages.set(message.id, message);
  }
  async update(id: string, patch: Partial<SandboxMessage>) {
    const current = this.messages.get(id);
    if (current) this.messages.set(id, { ...current, ...patch });
  }
  async remove(id: string) {
    this.messages.delete(id);
  }
  async listRecentInbound(limit: number) {
    return [...this.messages.values()]
      .filter((message) => message.kind === "inbound")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, Math.max(0, limit))
      .map((message) => message.id);
  }
}
