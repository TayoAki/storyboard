import { describeFolder, getDb, removeFolder } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../shared";

type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ about: z.string().max(600) }));
  return body.ok ? answer(await describeFolder(getDb(), account.id, (await params).id, body.data.about)) : body.response;
}
/** Off the list. The folder in the drive stays. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return answer(await removeFolder(getDb(), account.id, (await params).id));
}
