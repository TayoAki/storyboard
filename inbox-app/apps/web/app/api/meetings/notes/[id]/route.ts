import { changeNote, getDb, setNoteDeleted } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireMember } from "@/lib/account";
import { answer, idOf, readBody, refuse, writerOf, type RouteId } from "../../shared";

const schema = z.object({ body: z.string().max(200_000), version: z.number().int() });

/** Save a note over the version that was opened. 409 when someone else saved in between. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const { user, account } = await requireMember();
  const result = await changeNote(getDb(), account.id, await idOf(route), body.data, writerOf(user));
  return !result.ok && "conflict" in result ? refuse(409, result.error) : answer(result);
}

/** Take a note away. It can be brought back. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await setNoteDeleted(getDb(), (await requireAccount()).id, await idOf(route), true));
}

/** Bring back a note that was taken away. */
export async function POST(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await setNoteDeleted(getDb(), (await requireAccount()).id, await idOf(route), false));
}
