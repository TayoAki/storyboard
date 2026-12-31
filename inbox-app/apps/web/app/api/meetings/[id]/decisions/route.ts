import { addDecision, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../shared";

const schema = z.object({ text: z.string().max(5000) });

/** Write down a decision. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await addDecision(getDb(), (await requireAccount()).id, await idOf(route), body.data.text));
}
