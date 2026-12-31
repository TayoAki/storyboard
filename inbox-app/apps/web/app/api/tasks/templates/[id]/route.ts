import { deleteTaskTemplate, getDb, saveTaskTemplate } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, templateSchema } from "../../shared";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, templateSchema);
  return body.ok ? answer(await saveTaskTemplate(getDb(), account.id, body.data, (await params).id)) : body.response;
}
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteTaskTemplate(getDb(), (await requireAccount()).id, (await params).id));
}
