import { getDb, saveTaskProject } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, projectSchema, readBody } from "../shared";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, projectSchema);
  return body.ok ? answer(await saveTaskProject(getDb(), account.id, body.data)) : body.response;
}
