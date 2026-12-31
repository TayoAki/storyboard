import { archiveTaskProject, deleteTaskProject, getDb, saveTaskProject } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, projectSchema, readBody } from "../../shared";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, projectSchema);
  return body.ok ? answer(await saveTaskProject(getDb(), account.id, body.data, (await params).id)) : body.response;
}
/** Close a project, or open it again. Its tasks stay as they are. */
export async function PATCH(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ archived: z.boolean() }));
  return body.ok ? answer(await archiveTaskProject(getDb(), account.id, (await params).id, body.data.archived)) : body.response;
}
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteTaskProject(getDb(), (await requireAccount()).id, (await params).id));
}
