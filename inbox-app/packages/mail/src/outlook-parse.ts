import { cleanFileName, cleanMediaType, emailHtmlToText, makeSnippet, parseMessageHeaders, richEmailHtml, hasRichMarks, richFromEmailHtml, type Address, type Message, type MessageAttachment } from "@app/core";
import type { FilterableMessage } from "./filter";
import type { Draft } from "./provider";

/** Reading Microsoft Graph's messages. Written from Microsoft's reference; see outlook-graph.ts. */

/** The folders that mean something here. Outlook gives each its own id in every mailbox. */
export const FOLDER_NAMES = ["inbox", "sentitems", "drafts", "deleteditems", "junkemail", "archive"] as const;
export type FolderName = (typeof FOLDER_NAMES)[number];
/** Folder id -> which of the folders above it is. Any other folder is missing here. */
export type Folders = Map<string, FolderName>;

const SIZE = "Integer 0x0E08";
const LIGHT = ["id", "conversationId", "subject", "from", "sender", "toRecipients", "ccRecipients", "receivedDateTime", "lastModifiedDateTime", "isRead", "isDraft", "flag", "categories", "parentFolderId", "bodyPreview", "hasAttachments"];
const FILES = "attachments($select=id,name,contentType,size,isInline)";
/** What a line in the list needs. */
export const LIGHT_QUERY = { $select: LIGHT.join(",") };
/** The same, with the files and the size. */
export const SUMMARY_QUERY = { ...LIGHT_QUERY, $expand: `${FILES},singleValueExtendedProperties($filter=id eq '${SIZE}')` };
/** A message in full. */
export const FULL_QUERY = { $select: [...LIGHT, "body", "internetMessageHeaders"].join(","), $expand: FILES };

const address = (entry: any): Address => {
  const email = String(entry?.emailAddress?.address ?? "").trim().toLowerCase();
  const name = String(entry?.emailAddress?.name ?? "").trim();
  return { email, ...(name && name.toLowerCase() !== email ? { name } : {}) };
};
const addresses = (list: any): string[] => (Array.isArray(list) ? list : []).map((entry) => address(entry).email).filter((email) => email.includes("@"));
const date = (value: unknown): Date => {
  const time = Date.parse(String(value ?? ""));
  return Number.isFinite(time) ? new Date(time) : new Date(0);
};

export const folderOf = (data: any, folders: Folders): FolderName | null => folders.get(String(data?.parentFolderId ?? "")) ?? null;
export const isStarred = (data: any) => data?.flag?.flagStatus === "flagged";
export const categoriesOf = (data: any): string[] => (Array.isArray(data?.categories) ? data.categories.map(String) : []);
/** When it happened: a draft by its last change, anything else by when it came in or went out. */
export const timeOf = (data: any): Date => date(data?.isDraft ? (data.lastModifiedDateTime ?? data.receivedDateTime) : data?.receivedDateTime);
export const sizeOf = (data: any): number | null => {
  const value = Number((data?.singleValueExtendedProperties ?? []).find((entry: any) => String(entry?.id).toLowerCase() === SIZE.toLowerCase())?.value ?? NaN);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/** The attached files as Graph lists them. Pictures inside the text, and emails or links "attached", are left out. */
export const fileParts = (data: any): any[] | null =>
  Array.isArray(data?.attachments) ? data.attachments.filter((file: any) => file?.isInline !== true && (file?.["@odata.type"] ?? "#microsoft.graph.fileAttachment") === "#microsoft.graph.fileAttachment") : null;
/** A file is named by its place, as for Gmail: a message does not change, and Outlook's own ids are very long. */
export const filesOf = (data: any): MessageAttachment[] | undefined =>
  fileParts(data)?.map((file, index) => ({ id: `part-${index}`, name: cleanFileName(String(file.name ?? "")), type: cleanMediaType(String(file.contentType ?? "")), size: Number(file.size) || 0 }));

/**
 * Did Microsoft itself find that the sender's domain vouches for this email?
 * Its header names no server ("spf=pass (...) smtp.mailfrom=...; dkim=...;
 * dmarc=pass action=none ...;compauth=pass reason=100"). Anybody can put such
 * a header in an email, so with more than one there is no telling which is
 * Microsoft's, and the answer is no. So is anything that does not add up.
 */
export function outlookVouches(headers: unknown): boolean {
  const found = (Array.isArray(headers) ? headers : []).filter((header: any) => String(header?.name).toLowerCase() === "authentication-results");
  if (found.length !== 1) return false;
  let text = String(found[0].value ?? "").toLowerCase().replace(/"(?:\\.|[^"\\])*"/g, "");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\([^()]*\)/g, "");
  }
  if (/["()]/.test(text) || !/^\s*(spf|dkim)\s*=/.test(text)) return false;
  const result = (check: string) => text.split(";").map((entry) => new RegExp(`^\\s*${check}\\s*=\\s*(\\w+)`).exec(entry)?.[1]).filter(Boolean);
  const passed = (check: string) => { const results = result(check); return results.length === 1 && results[0] === "pass"; };
  return passed("dmarc") && passed("compauth");
}

/** The person wrote it. The folder decides; elsewhere the sender does, unless the email carries a check of mail from outside. */
function outbound(data: any, owner: string, folder: FolderName | null): boolean {
  if (data.isDraft === true || folder === "sentitems" || folder === "drafts") return true;
  if (folder === "inbox" || folder === "junkemail") return false;
  const checked = Array.isArray(data.internetMessageHeaders) && data.internetMessageHeaders.some((header: any) => String(header?.name).toLowerCase() === "authentication-results");
  return address(data.from ?? data.sender).email === owner && !checked;
}

/** What an email says, as text. */
export function bodyText(body: any): string {
  const content = String(body?.content ?? "");
  if (String(body?.contentType ?? "").toLowerCase() !== "html") return content;
  // Outlook wraps what was written here in a page of its own.
  const inner = /<body[^>]*>([\s\S]*)<\/body>/i.exec(content)?.[1] ?? content;
  return richFromEmailHtml(inner) ?? emailHtmlToText(content);
}

/** One Graph message as the app's Message. */
export function toOutlookMessage(data: any, ownerEmail: string, folders: Folders): Message {
  const folder = folderOf(data, folders);
  const body = data.body ? bodyText(data.body) : String(data.bodyPreview ?? "");
  const files = filesOf(data);
  const invitation = /eventMessage/i.test(String(data["@odata.type"] ?? ""));
  return {
    id: String(data.id),
    threadId: String(data.conversationId ?? data.id),
    from: address(data.from ?? data.sender),
    to: addresses(data.toRecipients),
    cc: addresses(data.ccRecipients),
    subject: String(data.subject ?? ""),
    bodyText: body,
    receivedAt: timeOf(data),
    isOutbound: outbound(data, ownerEmail.toLowerCase(), folder),
    authPass: outlookVouches(data.internetMessageHeaders),
    snippet: makeSnippet(String(data.bodyPreview ?? "") || body),
    // An invitation is a kind of message of its own in Outlook; elsewhere it is an email with a calendar part.
    headers: parseMessageHeaders([...(Array.isArray(data.internetMessageHeaders) ? data.internetMessageHeaders : []), ...(invitation ? [{ name: "Content-Type", value: "text/calendar; method=REQUEST" }] : [])]),
    ...(files ? { attachments: files } : {}),
    labels: categoriesOf(data),
    isRead: data.isRead !== false,
    isArchived: folder === null || folder === "archive",
    isStarred: isStarred(data),
    ...(folder === "deleteditems" ? { isTrashed: true } : {}),
  };
}

/** What a search looks at in one message. */
export function toFilterable(data: any, ownerEmail: string, folders: Folders): FilterableMessage {
  const from = address(data.from ?? data.sender);
  return {
    fromName: from.name ?? null, fromEmail: from.email, recipients: [...addresses(data.toRecipients), ...addresses(data.ccRecipients)], subject: String(data.subject ?? ""), createdAt: timeOf(data),
    labels: categoriesOf(data), inbound: !outbound(data, ownerEmail.toLowerCase(), folderOf(data, folders)), isRead: data.isRead !== false, starred: isStarred(data),
    size: sizeOf(data) ?? 0, files: fileParts(data)?.length ?? (data.hasAttachments === true ? 1 : 0),
  };
}

/** A message that is a draft, as the app's Draft. */
export function toOutlookDraft(data: any): Draft {
  const files = filesOf(data);
  const from = address(data.from ?? data.sender);
  return {
    draftId: String(data.id), threadId: String(data.conversationId ?? data.id),
    inReplyToMessageId: null, // Outlook does not say which message a draft answers
    to: addresses(data.toRecipients), cc: addresses(data.ccRecipients), subject: String(data.subject ?? ""), body: bodyText(data.body), updatedAt: timeOf(data),
    ...(from.email ? { from } : {}), ...(files ? { attachments: files } : {}),
  };
}

export const toRecipients = (list: string[]) => list.map((email) => ({ emailAddress: { address: email } }));
/** Plain text as it is; text with bold, italic or links as HTML. */
export const outlookBody = (text: string) => (hasRichMarks(text) ? { contentType: "HTML", content: richEmailHtml(text) } : { contentType: "Text", content: text });
