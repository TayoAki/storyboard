import { ATTACHMENT_LIMITS, formatBytes } from "@app/core";
import { getDb, isMailNotFound, mailDetailsFor } from "@app/db";
import { AttachmentTooLarge } from "@app/mail";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fileDownload, filePreview } from "@/lib/files";

export const dynamic = "force-dynamic";

/**
 * One attachment of an email in the signed-in person's own mailbox. It came
 * from a stranger, so it is a download (see `fileDownload`), or with `?view=1`
 * one of the few kinds of file that are safe to show (see `filePreview`).
 */
export async function GET(request: Request, { params }: { params: Promise<{ messageId: string; attachmentId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { messageId, attachmentId } = await params;
  const missing = () => refuse(404, "That attachment was not found.");
  if (messageId.length > 300 || attachmentId.length > 300) return missing();
  const account = await requireAccount();
  try {
    const file = await mailDetailsFor(getDb(), account).readAttachment(messageId, attachmentId, ATTACHMENT_LIMITS.download);
    if (new URL(request.url).searchParams.get("view") !== "1") return fileDownload(file.name, file.content);
    return filePreview(file.name, file.type, file.content) ?? refuse(415, "This file cannot be shown here. Download it to open it.");
  } catch (error) {
    if (error instanceof AttachmentTooLarge) return refuse(413, `This attachment is larger than ${formatBytes(ATTACHMENT_LIMITS.download)}. Open the email in your mail program to download it.`);
    if (isMailNotFound(error)) return missing();
    console.error("[mail] could not read an attachment", error);
    return refuse(502, "The mailbox could not be read just now. Try again in a moment.");
  }
}
