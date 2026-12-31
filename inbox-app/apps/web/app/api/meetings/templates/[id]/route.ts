import { deleteTemplate, getDb, updateTemplate } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, templateSchema, type RouteId } from "../../shared";

/** Change an agenda template. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, templateSchema);
  if (!body.ok) return body.response;
  return answer(await updateTemplate(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}

/** Delete an agenda template. Agendas made from it stay. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteTemplate(getDb(), (await requireAccount()).id, await idOf(route)));
}
