import { addNote, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, idOf, readBody, writerOf, type RouteId } from "../../shared";

const schema = z.object({ body: z.string().max(200_000) });

/** Add a note. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const { user, account } = await requireMember();
  return answer(await addNote(getDb(), account.id, await idOf(route), body.data.body, writerOf(user)));
}
