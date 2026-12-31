import { getDb, saveAgenda } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, pointSchema, readBody, type RouteId } from "../../shared";

const schema = z.object({ items: z.array(pointSchema.extend({ id: z.string().max(100).optional(), done: z.boolean() })).max(100), seen: z.array(z.string().max(100)).max(100) });

/** Store the agenda as it stands on the screen. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await saveAgenda(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}
