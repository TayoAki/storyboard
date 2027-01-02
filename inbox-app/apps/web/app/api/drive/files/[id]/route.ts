import { answerDriveFile, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, id, readBody } from "../../shared";

/** What to do with one attachment: save it, leave it, move it, or take it out again. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ do: z.enum(["save", "skip", "move", "remove"]), folderId: id.optional() }));
  return body.ok ? answer(await answerDriveFile(getDb(), account.id, (await params).id, body.data)) : body.response;
}
