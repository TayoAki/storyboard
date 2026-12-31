import { COMMENT_MAX, deleteComment, editComment, getDb, MAX_MENTIONS } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../shared";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ body: z.string().max(COMMENT_MAX), mentions: z.array(z.string().max(100)).max(MAX_MENTIONS).optional() });

/** Change your own comment. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, `A comment can have at most ${COMMENT_MAX} characters.`);
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return answer(await editComment(getDb(), actor, (await params).id, body.data));
}

/** Delete a comment: your own, or any as an admin. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { actor } = await requireMember();
  return answer(await deleteComment(getDb(), actor, (await params).id));
}
