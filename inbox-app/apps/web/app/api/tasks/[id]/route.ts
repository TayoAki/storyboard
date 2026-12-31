import { changeTask, deleteTask, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, fieldsSchema, readBody } from "../shared";

type Context = { params: Promise<{ id: string }> };

/** Change some fields of a task. What is left out stays as it is. */
export async function PATCH(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, fieldsSchema.partial());
  return body.ok ? answer(await changeTask(getDb(), account.id, (await params).id, body.data)) : body.response;
}
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteTask(getDb(), (await requireAccount()).id, (await params).id));
}
