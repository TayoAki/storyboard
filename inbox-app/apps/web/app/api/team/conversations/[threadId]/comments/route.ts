import { addComment, COMMENT_MAX, ensureConversation, getDb, MAX_MENTIONS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../../shared";

const schema = z.object({ body: z.string().max(COMMENT_MAX), mentions: z.array(z.string().max(100)).max(MAX_MENTIONS).optional() });

/** Comment on a conversation. Only people in the team see it; it is never part of an email. */
export async function POST(request: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, `A comment can have at most ${COMMENT_MAX} characters and mention ${MAX_MENTIONS} people.`);
  if (body.refused) return body.refused;
  const { account, actor } = await requireMember();
  const { threadId } = await params;
  const db = getDb();
  if (!(await ensureConversation(db, account, threadId))) return NextResponse.json({ error: "That conversation was not found." }, { status: 404 });
  return answer(await addComment(db, actor, { threadId, ...body.data }));
}
