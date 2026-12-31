import { changeConversation, CONVERSATION_STATUSES, ensureConversation, getDb, getTeamConversation } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../shared";

const schema = z.object({ assigneeId: z.string().min(1).max(100).nullable(), status: z.enum(CONVERSATION_STATUSES) }).partial().strict().refine((value) => value.assigneeId !== undefined || value.status !== undefined);

/** Assign a conversation, or say how far it is. The mailbox itself is not changed. */
export async function PATCH(request: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, "Choose a person or a status.");
  if (body.refused) return body.refused;
  const { account } = await requireMember();
  const { threadId } = await params;
  const db = getDb();
  if (!(await ensureConversation(db, account, threadId))) return NextResponse.json({ error: "That conversation was not found." }, { status: 404 });
  const result = await changeConversation(db, account.id, threadId, body.data);
  return result.ok ? NextResponse.json({ ok: true, conversation: await getTeamConversation(db, account.id, threadId) }) : answer(result);
}
