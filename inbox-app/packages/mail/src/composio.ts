import { createHmac, timingSafeEqual } from "node:crypto";
import type { Message } from "@app/core";
import type { Inverse, MailProvider } from "./provider";

/**
 * Gmail through Composio's REST API (v3.1).
 *
 * STATUS: written against Composio's published docs (tool slugs, execute
 * endpoint, webhook signature) but NOT yet run against a live Composio
 * project. Response shapes are read defensively; expect to adjust
 * `toMessage` after the first real call.
 */
const BASE = "https://backend.composio.dev/api/v3.1";

export class ComposioGmailProvider implements MailProvider {
  private labelIds = new Map<string, string>();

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

  async getMessage(id: string): Promise<Message> {
    return toMessage(await this.exec("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: id, format: "full" }), this.opts.ownerEmail);
  }

  /**
   * Read-only listing through GMAIL_FETCH_EMAILS with `ids_only`, following
   * `nextPageToken`. Like the rest of this adapter it is written from the docs
   * and has not been run against a live Composio project.
   */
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

  private async labelId(name: string): Promise<string> {
    const cached = this.labelIds.get(name);
    if (cached) return cached;
    // Per the docs, creating an existing label returns the existing one.
    const data = await this.exec("GMAIL_CREATE_LABEL", { label_name: name });
    const id: string | undefined = data.id ?? data.label?.id ?? data.response_data?.id;
    if (!id) throw new Error(`Could not resolve Gmail label "${name}"`);
    this.labelIds.set(name, id);
    return id;
  }

  private modify(messageId: string, add: string[], remove: string[]) {
    return this.exec("GMAIL_ADD_LABEL_TO_EMAIL", {
      message_id: messageId,
      ...(add.length ? { add_label_ids: add } : {}),
      ...(remove.length ? { remove_label_ids: remove } : {}),
    });
  }

  async addLabel(messageId: string, label: string): Promise<Inverse> {
    await this.modify(messageId, [await this.labelId(label)], []);
    return { op: "remove_label", messageId, label };
  }
  async archive(messageId: string): Promise<Inverse> {
    await this.modify(messageId, [], ["INBOX"]);
    return { op: "unarchive", messageId };
  }
  async markRead(messageId: string): Promise<Inverse> {
    await this.modify(messageId, [], ["UNREAD"]);
    return { op: "mark_unread", messageId };
  }
  async star(messageId: string): Promise<Inverse> {
    await this.modify(messageId, ["STARRED"], []);
    return { op: "unstar", messageId };
  }

  async createDraft(messageId: string, body: string) {
    const original = await this.getMessage(messageId);
    const data = await this.exec("GMAIL_CREATE_EMAIL_DRAFT", {
      recipient_email: original.from.email,
      subject: /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`,
      body,
      thread_id: original.threadId,
    });
    const draftId: string | undefined = data.id ?? data.draft?.id ?? data.response_data?.id;
    if (!draftId) throw new Error("Composio did not return a draft id");
    return { draftId, inverse: { op: "delete_draft", draftId } as Inverse };
  }

  async send(input: { to: string; subject: string; body: string }) {
    const data = await this.exec("GMAIL_SEND_EMAIL", { recipient_email: input.to, subject: input.subject, body: input.body });
    return { messageId: String(data.id ?? data.response_data?.id ?? "") };
  }
  async reply(messageId: string, body: string) {
    const original = await this.getMessage(messageId);
    const data = await this.exec("GMAIL_REPLY_TO_THREAD", { thread_id: original.threadId, message_body: body, recipient_email: original.from.email });
    return { messageId: String(data.id ?? data.response_data?.id ?? "") };
  }
  async forward(messageId: string, to: string) {
    const data = await this.exec("GMAIL_FORWARD_MESSAGE", { message_id: messageId, recipients: [to] });
    return { messageId: String(data.id ?? data.response_data?.id ?? "") };
  }

  async applyInverse(inverse: Inverse): Promise<void> {
    switch (inverse.op) {
      case "remove_label":
        await this.modify(inverse.messageId, [], [await this.labelId(inverse.label)]);
        return;
      case "unarchive":
        await this.modify(inverse.messageId, ["INBOX"], []);
        return;
      case "mark_unread":
        await this.modify(inverse.messageId, ["UNREAD"], []);
        return;
      case "unstar":
        await this.modify(inverse.messageId, [], ["STARRED"]);
        return;
      case "delete_draft":
        await this.exec("GMAIL_DELETE_DRAFT", { draft_id: inverse.draftId });
        return;
    }
  }
}

function header(payload: any, name: string): string {
  const headers: any[] = payload?.headers ?? [];
  return headers.find((h) => String(h.name).toLowerCase() === name)?.value ?? "";
}

function parseAddress(raw: string): { name?: string; email: string } {
  const match = raw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  return match ? { name: match[1]!.trim() || undefined, email: match[2]!.trim().toLowerCase() } : { email: raw.trim().toLowerCase() };
}

function decodeBody(payload: any): string {
  const parts: any[] = [];
  const walk = (part: any) => {
    if (!part) return;
    parts.push(part);
    (part.parts ?? []).forEach(walk);
  };
  walk(payload);
  const plain = parts.find((p) => p.mimeType === "text/plain" && p.body?.data);
  return plain ? Buffer.from(plain.body.data, "base64url").toString("utf8") : "";
}

function toMessage(data: any, ownerEmail: string): Message {
  const payload = data.payload ?? {};
  const from = parseAddress(data.sender ?? header(payload, "from"));
  const authResults = header(payload, "authentication-results").toLowerCase();
  return {
    id: String(data.messageId ?? data.id),
    threadId: String(data.threadId ?? data.thread_id ?? data.messageId ?? data.id),
    from,
    to: String(data.to ?? header(payload, "to")).split(",").map((t) => parseAddress(t).email).filter(Boolean),
    subject: String(data.subject ?? header(payload, "subject")),
    bodyText: String(data.messageText ?? data.message_text ?? decodeBody(payload)),
    receivedAt: new Date(data.messageTimestamp ?? Number(data.internalDate ?? Date.now())),
    isOutbound: from.email === ownerEmail.toLowerCase(),
    // Conservative: only true when Gmail's own header reports a DMARC pass.
    authPass: /dmarc=pass/.test(authResults),
  };
}

/**
 * Verify a Composio webhook: base64 HMAC-SHA256 over `${id}.${timestamp}.${rawBody}`,
 * sent as `v1,<signature>`. Rejects deliveries older than five minutes.
 */
export function verifyComposioWebhook(input: { secret: string; id: string | null; timestamp: string | null; signature: string | null; rawBody: string; now?: number }): boolean {
  const { secret, id, timestamp, signature, rawBody } = input;
  if (!secret || !id || !timestamp || !signature) return false;
  const age = Math.abs((input.now ?? Date.now()) / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`).digest();
  return signature.split(" ").some((candidate) => {
    const [version, value] = candidate.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
