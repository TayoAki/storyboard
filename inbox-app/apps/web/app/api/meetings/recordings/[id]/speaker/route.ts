import { getDb, nameSpeaker } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../../shared";

const schema = z.object({ track: z.enum(["me", "them", "room"]), atMs: z.number().int().min(0), name: z.string().max(200), everywhere: z.boolean() });

/** Say who was speaking. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await nameSpeaker(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}
