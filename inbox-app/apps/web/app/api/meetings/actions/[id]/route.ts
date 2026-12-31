import { changeAction, getDb, removeAction } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { actionSchema, answer, idOf, readBody, type RouteId } from "../../shared";

const schema = z.union([z.object({ done: z.boolean() }).strict(), actionSchema]);

/** Tick an action item, or change it. */
export async function PATCH(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await changeAction(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}

/** Remove an action item. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await removeAction(getDb(), (await requireAccount()).id, await idOf(route)));
}
