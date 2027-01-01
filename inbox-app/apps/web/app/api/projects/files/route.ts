import { getDb, renameProjectFile } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../tasks/shared";

const id = z.string().min(1).max(300);
/** Give a file a name of your own. An empty one brings the suggested name back. The email keeps the sender's name. */
export async function PATCH(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ messageId: id, fileId: id, name: z.string().max(300) }));
  return body.ok ? answer(await renameProjectFile(getDb(), account.id, body.data.messageId, body.data.fileId, body.data.name)) : body.response;
}
