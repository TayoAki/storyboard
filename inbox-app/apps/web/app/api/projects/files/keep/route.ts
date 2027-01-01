import { formatBytes } from "@app/core";
import { addLibraryFile, getDb, getTaskProject, isMailNotFound, LIBRARY_LIMITS, listProjectFiles, mailDetailsFor, taskClock } from "@app/db";
import { AttachmentTooLarge } from "@app/mail";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, refuse } from "../../../tasks/shared";

const id = z.string().min(1).max(300);
/** Copy a file of a project to Files, under the name it has in the project. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ projectId: id, messageId: id, fileId: id }));
  if (!body.ok) return body.response;
  const db = getDb();
  const project = await getTaskProject(db, account.id, body.data.projectId, (await taskClock(db, account.id)).today);
  const file = project && (await listProjectFiles(db, account.id, project)).find((entry) => entry.messageId === body.data.messageId && entry.fileId === body.data.fileId);
  if (!file) return refuse(404, "That file was not found.");
  try {
    const { content } = await mailDetailsFor(db, account).readAttachment(file.messageId, file.fileId, LIBRARY_LIMITS.file);
    return answer(await addLibraryFile(db, { accountId: account.id, name: file.name, type: file.type, content }));
  } catch (error) {
    if (error instanceof AttachmentTooLarge) return refuse(413, `A file there can be up to ${formatBytes(LIBRARY_LIMITS.file)}. Download this one instead.`);
    if (isMailNotFound(error)) return refuse(404, "That file was not found.");
    console.error("[projects] could not copy a file", error);
    return refuse(502, "The mailbox could not be read just now. Try again in a moment.");
  }
}
