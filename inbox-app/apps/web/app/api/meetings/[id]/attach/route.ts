import { attachMeeting, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../shared";

const schema = z.object({ to: z.string().max(200) });

/** Move everything written for this meeting to another one. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await attachMeeting(getDb(), (await requireAccount()).id, await idOf(route), body.data.to));
}
