import { cleanFileName, cleanMediaType, type MessageAttachment } from "@app/core";
import { createHash } from "node:crypto";
import { isMissing, toDraft } from "./composio-parse";
import { AttachmentNotFound, AttachmentTooLarge, type AttachmentContent, type DraftFilesInput, type OutgoingFile } from "./files";
import { DraftNotFound } from "./provider";

/**
 * Attachments through Composio. Written from the published reference
 * (GMAIL_GET_ATTACHMENT, the `attachment` argument of the draft tools, and the
 * files/upload/request endpoint). NOT run against a live project.
 */
type Part = { attachmentId: string; name: string; type: string; size: number };

/** Every attached file of a Gmail message, or null when the response did not carry the parts. */
export function attachmentParts(data: any): Part[] | null {
  const payload = data?.payload;
  const parts: Part[] = [];
  const walk = (part: any) => {
    if (!part) return;
    const id = part.body?.attachmentId ?? part.body?.attachment_id;
    if (part.filename && id) parts.push({ attachmentId: String(id), name: String(part.filename), type: String(part.mimeType ?? ""), size: Number(part.body?.size) || 0 });
    (Array.isArray(part.parts) ? part.parts : []).forEach(walk);
  };
  walk(payload);
  if (parts.length > 0) return parts;
  const listed = data?.attachmentList ?? data?.attachment_list;
  if (Array.isArray(listed)) {
    return listed.filter((file) => file?.attachmentId ?? file?.attachment_id).map((file) => ({
      attachmentId: String(file.attachmentId ?? file.attachment_id), name: String(file.filename ?? file.fileName ?? ""), type: String(file.mimeType ?? file.mimetype ?? ""), size: Number(file.size) || 0,
    }));
  }
  return payload?.mimeType || payload?.parts ? [] : null;
}

/**
 * Gmail gives an attachment a new, very long id every time the message is
 * read. A message never changes, so its place in the message names it here.
 */
export const attachmentsOf = (data: any): MessageAttachment[] | undefined =>
  attachmentParts(data)?.map((part, index) => ({ id: `part-${index}`, name: cleanFileName(part.name), type: cleanMediaType(part.type), size: part.size }));

export function partById(data: any, id: string): Part | null {
  const match = /^part-(\d{1,3})$/.exec(id);
  return (match && attachmentParts(data)?.[Number(match[1])]) || null;
}

/** Hosts Composio hands out file links on. A link anywhere else is not followed. */
const FILE_HOSTS = [".composio.dev", ".amazonaws.com", ".r2.cloudflarestorage.com", ".blob.core.windows.net"];
export function isFileHost(url: string): boolean {
  try {
    const { protocol, hostname, username, password } = new URL(url);
    return protocol === "https:" && !username && !password && FILE_HOSTS.some((host) => hostname.endsWith(host));
  } catch {
    return false;
  }
}

/** Read a response up to a limit, and stop there. */
async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw new AttachmentTooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return Buffer.from(await response.arrayBuffer());
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new AttachmentTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The content behind a GMAIL_GET_ATTACHMENT answer: a link to fetch (without the API key), or the content itself. */
export async function attachmentContent(data: any, maxBytes: number): Promise<Buffer> {
  const file = data?.file ?? data?.response_data?.file ?? data;
  const inline = typeof data?.data === "string" ? data.data : typeof file?.data === "string" ? file.data : null;
  const link = file?.s3url ?? file?.s3_url ?? file?.url;
  if (typeof link === "string") {
    if (!isFileHost(link)) throw new Error("Composio returned a file link on an unknown host");
    const response = await fetch(link, { redirect: "error" });
    if (!response.ok) throw new Error(`The attachment could not be fetched (${response.status})`);
    return readLimited(response, maxBytes);
  }
  if (inline === null) throw new Error("Composio did not return the attachment");
  const content = Buffer.from(inline, "base64url");
  if (content.length > maxBytes) throw new AttachmentTooLarge();
  return content;
}

/** Hand a file to Composio's storage and return how a tool refers to it. */
export async function uploadFile(base: string, apiKey: string, toolSlug: string, file: Omit<OutgoingFile, "id">, toolkit = "gmail", send: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<{ name: string; mimetype: string; s3key: string }> {
  const response = await send(`${base}/files/upload/request`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify({ toolkit_slug: toolkit, tool_slug: toolSlug, filename: file.name, mimetype: file.type, md5: createHash("md5").update(file.content).digest("hex") }),
  });
  const json: any = await response.json().catch(() => ({}));
  const url = json.new_presigned_url ?? json.newPresignedUrl;
  if (!response.ok || !json.key || typeof url !== "string") throw new Error(`Composio did not accept the file “${file.name}” (${response.status})`);
  if (!isFileHost(url)) throw new Error("Composio returned an upload link on an unknown host");
  const stored = await send(url, {
    method: "PUT",
    headers: { "content-type": file.type, ...(json.metadata?.storage_backend === "azure_blob_storage" ? { "x-ms-blob-type": "BlockBlob" } : {}) },
    body: new Uint8Array(file.content),
    redirect: "error",
  });
  if (!stored.ok) throw new Error(`The file “${file.name}” could not be uploaded (${stored.status})`);
  return { name: file.name, mimetype: file.type, s3key: String(json.key) };
}

type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;

/** One attachment of a message. The message is read again first: Gmail's own attachment ids only work for a short time. */
export async function readMessageFile(call: Call, messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent> {
  const data = await call("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", { message_id: messageId, format: "full" });
  const part = partById(data, attachmentId);
  if (!part) throw new AttachmentNotFound();
  if (part.size > maxBytes) throw new AttachmentTooLarge();
  const listed = attachmentsOf(data)!.find((file) => file.id === attachmentId)!;
  const content = await attachmentContent(await call("GMAIL_GET_ATTACHMENT", { message_id: messageId, attachment_id: part.attachmentId, file_name: listed.name }), maxBytes);
  return { ...listed, size: content.length, content };
}

/**
 * Per the reference, GMAIL_UPDATE_DRAFT keeps the draft's files when
 * `attachment` is left out and replaces all of them when it is given. So the
 * files that stay are read and handed over again together with the new ones.
 * The whole list is sent each time, so a repeated call ends the same.
 */
export async function replaceDraftFiles(call: Call, upload: (file: OutgoingFile) => Promise<unknown>, draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]> {
  const read = async () => {
    try {
      const raw = await call("GMAIL_GET_DRAFT", { draft_id: draftId, format: "full" });
      return { message: (raw.draft ?? raw).message ?? {}, files: toDraft(raw)?.attachments ?? [] };
    } catch (error) {
      throw isMissing(error) ? new DraftNotFound(draftId) : error;
    }
  };
  const now = await read();
  // Places shift when a file is taken off, so a file is recognised by its name and size.
  const same = (a: { name: string; size: number }, b: { name: string; size: number }) => a.name === b.name && a.size === b.size;
  const { keep, add } = files;
  const added = (file: MessageAttachment) => add.some((next) => same({ name: next.name, size: next.content.length }, file));
  const kept = now.files.filter((file) => (keep === "all" || keep.some((wanted) => same(wanted, file))) && !added(file));
  if (add.length === 0 && kept.length === now.files.length) return now.files;
  const refs: unknown[] = [];
  for (const file of kept) {
    const part = partById(now.message, file.id)!;
    const answer = await call("GMAIL_GET_ATTACHMENT", { message_id: String(now.message.id ?? now.message.messageId ?? ""), attachment_id: part.attachmentId, file_name: file.name });
    refs.push(await upload({ id: file.id, name: file.name, type: file.type, content: await attachmentContent(answer, 25 * 1024 * 1024) }));
  }
  for (const file of add) refs.push(await upload(file));
  await call("GMAIL_UPDATE_DRAFT", { draft_id: draftId, attachment: refs });
  const after = (await read()).files;
  // The reference does not say whether an empty list clears them. Check, rather than tell the user a file is gone when it is not.
  if (after.length !== refs.length) throw new Error("Gmail did not change the draft's files as asked");
  return after;
}
