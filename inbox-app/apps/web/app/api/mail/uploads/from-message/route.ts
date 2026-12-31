import { ATTACHMENT_LIMITS, formatBytes } from "@app/core";
import { getDb, isMailNotFound, mailDetailsFor, saveUpload } from "@app/db";
import { AttachmentTooLarge } from "@app/mail";
import { NextResponse } from "next/server";
import { z } from "zod";
import { idField, refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../../_input";

const schema = z.object({ composerId: z.string().max(100), messageId: idField, attachmentId: idField });

/** Take a file of an email in this mailbox along into the email being written (a forward). It is held like an uploaded one, under the same limits. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Say which file.");
  if ("refused" in input) return input.refused;
  const account = await requireAccount();
  const db = getDb();
  const { composerId, messageId, attachmentId } = input.value;
  try {
    const file = await mailDetailsFor(db, account).readAttachment(messageId, attachmentId, ATTACHMENT_LIMITS.file);
    const kept = await saveUpload(db, { accountId: account.id, composerId, name: file.name, type: file.type, content: file.content });
    return kept.ok ? NextResponse.json({ ok: true, upload: kept.upload }) : refuse(400, kept.error);
  } catch (error) {
    if (error instanceof AttachmentTooLarge) return refuse(413, `Larger than ${formatBytes(ATTACHMENT_LIMITS.file)}, so it cannot go along from here. Remove it to send without it.`);
    if (isMailNotFound(error)) return refuse(404, "That file was not found.");
    console.error("[mail] could not copy an attachment", error);
    return refuse(502, "The file could not be read just now. Remove it, or reload the page to try again.");
  }
}
