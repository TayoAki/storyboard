import { getDb, saveTaskTemplate } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, templateSchema } from "../shared";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, templateSchema);
  return body.ok ? answer(await saveTaskTemplate(getDb(), account.id, body.data)) : body.response;
}
