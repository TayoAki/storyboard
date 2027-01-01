import { cleanFileName, type MessageAttachment } from "@app/core";
import { AttachmentNotFound, AttachmentTooLarge, type AttachmentContent, type DraftFilesInput, type OutgoingFile } from "./files";
import { isGone, messagePath, type Graph } from "./outlook-graph";
import { fileParts, filesOf, folderOf, FULL_QUERY, outlookBody, toRecipients, type Folders } from "./outlook-parse";
import { DraftNotFound } from "./provider";

/** Drafts, files and sending in Outlook. A draft is an ordinary message with `isDraft`, and keeps its id when it is sent. */

const FILE = "#microsoft.graph.fileAttachment";
/** Graph takes a file in one piece up to 3 MB; a larger one goes in parts. */
const ONE_PIECE = 2.9 * 1024 * 1024;
/** Parts must be a multiple of 320 KiB. */
const PART = 10 * 320 * 1024;

/** The draft as Graph has it, or null when it is gone: deleted, thrown away or sent. */
export async function readDraft(graph: Graph, folders: Folders, draftId: string): Promise<any | null> {
  try {
    const data = await graph.get(messagePath(draftId), FULL_QUERY);
    return data.isDraft === true && folderOf(data, folders) !== "deleteditems" ? data : null;
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

/** A new draft: an answer to `answers` in its conversation, or one that starts a conversation. */
export async function makeDraft(graph: Graph, input: { answers: string | null; to: string[]; cc?: string[]; subject: string; body: string }): Promise<string> {
  const message = { toRecipients: toRecipients(input.to), ccRecipients: toRecipients(input.cc ?? []), body: outlookBody(input.body) };
  // An answer keeps the subject Outlook gives it ("Re: ..."): another subject could start a new conversation.
  const made = input.answers
    ? await graph.call("POST", `${messagePath(input.answers)}/createReply`, { body: { message } })
    : await graph.call("POST", "/me/messages", { body: { ...message, subject: input.subject } });
  if (!made.id) throw new Error("Outlook did not return a draft");
  return String(made.id);
}

/** Send a draft made a moment ago. When Outlook clearly refuses, the draft is taken away again. */
export async function sendMade(graph: Graph, id: string): Promise<{ messageId: string }> {
  try {
    await graph.call("POST", `${messagePath(id)}/send`);
  } catch (error) {
    const status = (error as { status?: number }).status ?? 0;
    if (status >= 400 && status < 500) await graph.call("DELETE", messagePath(id)).catch(() => undefined);
    throw error;
  }
  return { messageId: id };
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Put a note above what a forwarded email says. */
export function withNote(body: any, note: string): { contentType: string; content: string } {
  const content = String(body?.content ?? "");
  if (String(body?.contentType ?? "").toLowerCase() !== "html") return { contentType: "Text", content: `${note}\n\n${content}` };
  const written = outlookBody(note);
  const html = `<div>${written.contentType === "HTML" ? written.content : escape(note).replace(/\r?\n/g, "<br>")}</div><br>`;
  const opening = /<body[^>]*>/i.exec(content);
  const at = opening ? opening.index + opening[0].length : 0;
  return { contentType: "HTML", content: content.slice(0, at) + html + content.slice(at) };
}

// ---- files ------------------------------------------------------------------

const attachmentsPath = (messageId: string) => `${messagePath(messageId)}/attachments`;

export async function readOutlookFile(graph: Graph, messageId: string, attachmentId: string, maxBytes: number): Promise<AttachmentContent> {
  const data = await graph.get(messagePath(messageId), FULL_QUERY);
  const index = Number(/^part-(\d{1,3})$/.exec(attachmentId)?.[1] ?? NaN);
  const part = fileParts(data)?.[index];
  if (!part) throw new AttachmentNotFound();
  // The size Outlook gives includes a little of its own.
  if (Number(part.size) > maxBytes * 1.01 + 4096) throw new AttachmentTooLarge();
  const file = await graph.get(`${attachmentsPath(messageId)}/${encodeURIComponent(String(part.id))}`);
  if (typeof file.contentBytes !== "string") throw new Error("Outlook did not return the attachment");
  const content = Buffer.from(file.contentBytes, "base64");
  if (content.length > maxBytes) throw new AttachmentTooLarge();
  return { ...filesOf(data)![index]!, size: content.length, content };
}

/** Where Outlook takes the parts of a large file. The address carries its own permission, so it is used only on Microsoft's hosts. */
function isUploadHost(address: string): boolean {
  try {
    const { protocol, hostname, username, password } = new URL(address);
    return protocol === "https:" && !username && !password && [".office.com", ".office365.com", ".outlook.com", ".microsoft.com"].some((host) => hostname.endsWith(host));
  } catch {
    return false;
  }
}

async function addFile(graph: Graph, draftId: string, file: OutgoingFile): Promise<void> {
  if (file.content.length <= ONE_PIECE) {
    await graph.call("POST", attachmentsPath(draftId), { body: { "@odata.type": FILE, name: file.name, contentType: file.type, contentBytes: file.content.toString("base64") } });
    return;
  }
  const session = await graph.call("POST", `${attachmentsPath(draftId)}/createUploadSession`, { body: { AttachmentItem: { attachmentType: "file", name: file.name, size: file.content.length, contentType: file.type } } });
  if (typeof session.uploadUrl !== "string" || !isUploadHost(session.uploadUrl)) throw new Error("Outlook returned an upload address on an unknown host");
  for (let start = 0; start < file.content.length; start += PART) {
    const part = file.content.subarray(start, start + PART);
    const response = await fetch(session.uploadUrl, {
      method: "PUT", redirect: "error", body: new Uint8Array(part),
      headers: { "content-type": "application/octet-stream", "content-range": `bytes ${start}-${start + part.length - 1}/${file.content.length}` },
    });
    if (!response.ok) throw new Error(`The file “${file.name}” could not be uploaded (${response.status})`);
  }
}

/** Near enough to be the same file: Outlook counts a little of its own on top. */
const sameFile = (mine: { name: string; size: number }, theirs: { name: string; size: number }) =>
  cleanFileName(mine.name) === theirs.name && theirs.size >= mine.size && theirs.size - mine.size <= 4096 + mine.size * 0.01;

/**
 * Take off what does not stay, then put on what is new. A new file that is
 * already there from an earlier try is put on afresh, so repeating the call
 * ends the same.
 */
export async function setOutlookFiles(graph: Graph, folders: Folders, draftId: string, files: DraftFilesInput): Promise<MessageAttachment[]> {
  const read = async () => {
    const data = await readDraft(graph, folders, draftId);
    if (!data) throw new DraftNotFound(draftId);
    return data;
  };
  const now = await read();
  const parts = fileParts(now) ?? [];
  const listed = filesOf(now) ?? [];
  const stays = (file: MessageAttachment) =>
    (files.keep === "all" || files.keep.some((wanted) => wanted.name === file.name && wanted.size === file.size)) && !files.add.some((next) => sameFile({ name: next.name, size: next.content.length }, file));
  const leaving = parts.filter((_part, index) => !stays(listed[index]!));
  if (leaving.length === 0 && files.add.length === 0) return listed;
  for (const part of leaving) {
    await graph.call("DELETE", `${attachmentsPath(draftId)}/${encodeURIComponent(String(part.id))}`).catch((error) => { if (!isGone(error)) throw error; });
  }
  for (const file of files.add) await addFile(graph, draftId, file);
  const after = filesOf(await read()) ?? [];
  if (after.length !== parts.length - leaving.length + files.add.length) throw new Error("Outlook did not change the draft's files as asked");
  return after;
}
