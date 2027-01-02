import { addFolder, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, id, readBody } from "../shared";

/** Let attachments go to one more folder. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ path: z.string().max(400), about: z.string().max(600).optional(), remoteId: id.nullish() }));
  return body.ok ? answer(await addFolder(getDb(), account.id, body.data)) : body.response;
}
