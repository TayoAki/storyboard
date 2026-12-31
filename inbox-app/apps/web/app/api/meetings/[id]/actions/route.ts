import { addAction, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { actionSchema, answer, idOf, readBody, type RouteId } from "../../shared";

/** Add an action item. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, actionSchema);
  if (!body.ok) return body.response;
  return answer(await addAction(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}
