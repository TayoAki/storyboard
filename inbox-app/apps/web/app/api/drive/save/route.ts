import { driveFilesOf, getDb, getDriveSettings, listFolders, mailReaderFor, saveToDrive } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../mail/_lib";
import { answer, id, readBody, refuse } from "../shared";

export const dynamic = "force-dynamic";

/** What the "Save to drive" window needs: where files can go, and which files of this email are there already. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const messageId = (new URL(request.url).searchParams.get("message") ?? "").slice(0, 300);
  const account = await requireAccount();
  const db = getDb();
  const [settings, folders, files] = await Promise.all([getDriveSettings(db, account.id), listFolders(db, account.id), driveFilesOf(db, account.id, [messageId])]);
  return NextResponse.json({ drive: settings.drive?.name ?? null, folders: folders.map(({ id, path }) => ({ id, path })), files: files.map(({ fileId, state, folder, url }) => ({ fileId, state, folder, url })) }, { headers: { "cache-control": "no-store" } });
}

/** Save one attachment of an email. Its name and its email are read from the mailbox, never taken from the request. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ messageId: id, fileId: id, folderId: id }));
  if (!body.ok) return body.response;
  const db = getDb();
  try {
    const message = await mailReaderFor(db, account).getMessage(body.data.messageId);
    const file = message.attachments?.find((entry) => entry.id === body.data.fileId);
    if (!file) return refuse(404, "That file was not found.");
    return answer(await saveToDrive(db, account.id, { threadId: message.threadId, messageId: message.id, fileId: file.id, name: file.name, type: file.type, size: file.size, from: message.from.name || message.from.email, subject: message.subject, receivedAt: message.receivedAt }, body.data.folderId));
  } catch (error) {
    return mailError(error);
  }
}
