import { changeDecision, getDb, removeDecision } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../shared";

const schema = z.object({ text: z.string().max(5000).optional(), reversed: z.boolean().optional() });

/** Reword a decision, or mark it as taken back. */
export async function PATCH(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await changeDecision(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}

/** Remove a decision. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await removeDecision(getDb(), (await requireAccount()).id, await idOf(route)));
}
