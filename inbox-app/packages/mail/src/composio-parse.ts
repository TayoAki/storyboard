import { createHmac, timingSafeEqual } from "node:crypto";
import { makeSnippet, parseMessageHeaders, type Address, type Message } from "@app/core";
import { attachmentsOf } from "./composio-files";
import type { Draft } from "./provider";

/**
 * Reading Composio's Gmail responses. Like the adapter, this is written from
 * the published docs and Gmail's message format, NOT from a live project:
 * every field is read defensively, with the Gmail API name as the fallback.
 */

/** Gmail labels that describe state, not a label the user would pick. They surface as flags on Message, never in `labels`. */
export const STATE_LABELS = new Set(["INBOX", "UNREAD", "STARRED", "SENT", "DRAFT", "TRASH", "SPAM", "IMPORTANT", "CHAT"]);

/** The error of a call about something Gmail no longer has. */
export const isMissing = (error: unknown) => /not found|404|invalid id/i.test(error instanceof Error ? error.message : String(error));

export function header(payload: any, name: string): string {
  const headers: any[] = payload?.headers ?? [];
  return headers.find((h) => String(h?.name).toLowerCase() === name)?.value ?? "";
}

export function parseAddress(raw: string): Address {
  const match = raw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  return match ? { name: match[1]!.trim() || undefined, email: match[2]!.trim().toLowerCase() } : { email: raw.trim().toLowerCase() };
}

/** A header list of addresses ("A <a@x>, b@y") as lower-cased addresses. Commas inside quoted names are respected. */
export function parseAddressList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.flatMap((entry) => parseAddressList(entry));
  const text = String(raw ?? "");
  const parts = text.match(/(?:"[^"]*"|[^,])+/g) ?? [];
  return parts.map((part) => parseAddress(part).email).filter((email) => email.includes("@"));
}

/**
 * The Content-Type of every part of this email, so a calendar part is seen. Not
 * of an email attached to it: that one's invitation is not this email's. Only
 * the type is taken, never another header a part might carry.
 */
export function partTypes(payload: any): { name: string; value: string }[] {
  const types: { name: string; value: string }[] = [];
  const walk = (part: any, depth: number) => {
    if (!part || depth > 10 || types.length >= 100) return;
    const header = Array.isArray(part.headers) ? part.headers.find((h: any) => String(h?.name ?? "").toLowerCase() === "content-type") : undefined;
    const value = String(header?.value ?? part.mimeType ?? "");
    if (value) types.push({ name: "Content-Type", value });
    if (!/^message\//i.test(value) && Array.isArray(part.parts)) for (const child of part.parts) walk(child, depth + 1);
  };
  for (const part of Array.isArray(payload?.parts) ? payload.parts : []) walk(part, 0);
  return types;
}

export function decodeBody(payload: any): string {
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

/** The label ids on a message, or null when the response did not carry them. */
export function labelIdsOf(data: any): string[] | null {
  const ids = data?.labelIds ?? data?.label_ids;
  return Array.isArray(ids) ? ids.map(String) : null;
}

const timestamp = (data: any): Date => {
  const value = data?.messageTimestamp ?? data?.internalDate;
  const parsed = value == null ? NaN : /^\d+$/.test(String(value)) ? Number(value) : Date.parse(String(value));
  return new Date(Number.isFinite(parsed) ? parsed : Date.now());
};

/**
 * One Composio/Gmail message as the app's Message. `labelName` turns a label
 * id into its name; ids it does not know are kept as they are.
 */
export function toMessage(data: any, ownerEmail: string, labelName: (id: string) => string = (id) => id): Message {
  const payload = data.payload ?? {};
  const from = parseAddress(String(data.sender ?? header(payload, "from")));
  const authResults = header(payload, "authentication-results").toLowerCase();
  const ids = labelIdsOf(data);
  const has = (id: string) => ids?.includes(id);
  const body = String(data.messageText ?? data.message_text ?? decodeBody(payload));
  const cc = parseAddressList(data.cc ?? header(payload, "cc"));
  const attachments = attachmentsOf(data);
  return {
    id: String(data.messageId ?? data.id),
    threadId: String(data.threadId ?? data.thread_id ?? data.messageId ?? data.id),
    from,
    to: parseAddressList(data.to ?? header(payload, "to")),
    subject: String(data.subject ?? header(payload, "subject")),
    bodyText: body,
    receivedAt: timestamp(data),
    isOutbound: from.email === ownerEmail.toLowerCase() || has("SENT") === true,
    // Conservative: only true when Gmail's own header reports a DMARC pass.
    authPass: /dmarc=pass/.test(authResults),
    cc,
    snippet: String(data.snippet ?? data.preview?.body ?? "") || makeSnippet(body),
    headers: parseMessageHeaders([...(Array.isArray(payload.headers) ? payload.headers : []), ...partTypes(payload)]),
    ...(attachments ? { attachments } : {}),
    // Flags are only stated when Gmail told us the labels; otherwise they stay "not reported".
    ...(ids
      ? {
          labels: ids.filter((id) => !STATE_LABELS.has(id)).map(labelName),
          isRead: !has("UNREAD"),
          isArchived: !has("INBOX") && !has("SENT") && !has("DRAFT") && !has("TRASH") && !has("SPAM"),
          isStarred: has("STARRED") === true,
        }
      : {}),
  };
}

/** A Gmail draft resource ({id, message}) as the app's Draft, or null when it has no id. */
export function toDraft(data: any): Draft | null {
  const draft = data?.draft ?? data;
  const draftId = draft?.id ?? draft?.draft_id ?? draft?.draftId;
  const message = draft?.message ?? {};
  if (!draftId) return null;
  const payload = message.payload ?? {};
  const attachments = attachmentsOf(message);
  return {
    draftId: String(draftId),
    threadId: String(message.threadId ?? message.thread_id ?? draft.threadId ?? ""),
    // Gmail records what a draft answers as an RFC Message-ID header, not as a Gmail message id.
    inReplyToMessageId: null,
    to: parseAddressList(message.to ?? header(payload, "to")),
    cc: parseAddressList(message.cc ?? header(payload, "cc")),
    subject: String(message.subject ?? header(payload, "subject")),
    body: String(message.messageText ?? message.message_text ?? decodeBody(payload)),
    updatedAt: timestamp(message),
    ...(attachments ? { attachments } : {}),
  };
}

/**
 * Verify a Composio webhook: base64 HMAC-SHA256 over `${id}.${timestamp}.${rawBody}`,
 * sent as `v1,<signature>`. Rejects deliveries older than five minutes.
 */
export function verifyComposioWebhook(input: { secret: string; id: string | null; timestamp: string | null; signature: string | null; rawBody: string; now?: number }): boolean {
  const { secret, id, timestamp: sentAt, signature, rawBody } = input;
  if (!secret || !id || !sentAt || !signature) return false;
  const age = Math.abs((input.now ?? Date.now()) / 1000 - Number(sentAt));
  if (!Number.isFinite(age) || age > 300) return false;
  const expected = createHmac("sha256", secret).update(`${id}.${sentAt}.${rawBody}`).digest();
  return signature.split(" ").some((candidate) => {
    const [version, value] = candidate.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
