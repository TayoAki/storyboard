import { createHmac, timingSafeEqual } from "node:crypto";
import { emailHtmlToText, hasRichMarks, makeSnippet, parseMessageHeaders, richEmailHtml, richFromEmailHtml, type Address, type Message } from "@app/core";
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

/** The first part of a type that is part of the message itself: not an attached file, and not part of an email attached to it. */
function bodyPart(payload: any, type: string): string | null {
  const walk = (part: any, depth: number): string | null => {
    if (!part || depth > 12) return null;
    const mime = String(part.mimeType ?? "").toLowerCase();
    if (mime === type && part.body?.data && !part.filename) return Buffer.from(String(part.body.data), "base64url").toString("utf8");
    if (mime.startsWith("message/")) return null;
    for (const child of Array.isArray(part.parts) ? part.parts : []) {
      const found = walk(child, depth + 1);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(payload, 0);
}

/** The HTML version, as it was sent. Hostile: see `readHtml` in provider.ts. */
export const htmlBody = (payload: any): string | null => bodyPart(payload, "text/html");

/** The text version. An email sent as HTML only gives the text a reader of it would see. */
export function decodeBody(payload: any): string {
  const html = htmlBody(payload);
  // An email written here with formatting comes back with its marks.
  const own = html === null ? null : richFromEmailHtml(html);
  if (own !== null) return own;
  const plain = bodyPart(payload, "text/plain");
  if (plain !== null) return plain;
  return html === null ? "" : emailHtmlToText(html);
}

/** The id of an email that was just sent, wherever the response put it. */
export const sentId = (data: any) => String(data.id ?? data.response_data?.id ?? data.message?.id ?? "");

/** Gmail's own estimate of a message's size, or null when the response did not carry it. */
export const sizeOf = (data: any): number | null => {
  const size = Number(data?.sizeEstimate ?? data?.size_estimate ?? NaN);
  return Number.isFinite(size) && size >= 0 ? size : null;
};

/** GMAIL_LIST_SEND_AS: Gmail's `sendAs` list. Aliases that are not verified are left out. */
export function sendAsList(data: any): { email: string; name?: string; primary: boolean }[] {
  const list = data?.sendAs ?? data?.send_as ?? data?.response_data?.sendAs;
  return (Array.isArray(list) ? list : [])
    .map((entry: any) => ({ email: String(entry?.sendAsEmail ?? "").trim().toLowerCase(), name: String(entry?.displayName ?? "").trim() || undefined, primary: entry?.isPrimary === true, status: entry?.verificationStatus }))
    .filter((entry) => entry.email.includes("@") && (entry.primary || entry.status === undefined || entry.status === "accepted"))
    .map(({ status: _status, ...entry }) => entry);
}

/** The label ids on a message, or null when the response did not carry them. */
export function labelIdsOf(data: any): string[] | null {
  const ids = data?.labelIds ?? data?.label_ids;
  return Array.isArray(ids) ? ids.map(String) : null;
}

/**
 * Did Gmail itself find that the sender's domain vouches for this email? The
 * header repeats text the sender chose: `dmarc=pass@evil.test` is a valid
 * address, and a quoted one may even hold "; dmarc=pass". So quoted text and
 * comments are taken out first, the result has to be an entry of its own, and
 * anything that does not add up is a no.
 */
export function dmarcPassed(raw: string): boolean {
  let text = raw.toLowerCase().replace(/"(?:\\.|[^"\\])*"/g, "");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\([^()]*\)/g, "");
  }
  if (/["()]/.test(text) || !/^\s*mx\.google\.com\s*;/.test(text)) return false;
  const results = text.split(";").map((entry) => /^\s*dmarc\s*=\s*(\w+)/.exec(entry)?.[1]).filter(Boolean);
  return results.length === 1 && results[0] === "pass";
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
  const authResults = header(payload, "authentication-results");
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
    // Anybody can write the owner's address in "From", so Gmail's labels decide. Without them: mail
    // that came in from outside carries Gmail's check of it, and what the owner sent does not.
    isOutbound: ids ? has("SENT") === true || has("DRAFT") === true : from.email === ownerEmail.toLowerCase() && !authResults,
    authPass: dmarcPassed(authResults),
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
          ...(has("TRASH") ? { isTrashed: true } : {}),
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

/** What a draft is given: plain text as it is, and text with bold, italic or links as HTML. */
export const draftBody = (body: string) => (hasRichMarks(body) ? { body: richEmailHtml(body), is_html: true } : { body, is_html: false });
