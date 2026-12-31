import { getDb, getTeamConversation, listMembers, pingPresence } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { readBody } from "../../../shared";

const schema = z.object({ doing: z.enum(["reading", "replying"]).nullable() });

/** "I am reading / replying to this", every few seconds from an open screen. Answers with who else is, and who it is assigned to. */
export async function POST(request: Request, { params }: { params: Promise<{ threadId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, "Say reading, replying or nothing.");
  if (body.refused) return body.refused;
  const { account, actor } = await requireMember();
  const { threadId } = await params;
  if (threadId.length > 300) return NextResponse.json({ error: "That conversation was not found." }, { status: 404 });
  const db = getDb();
  // A mailbox with one person: nothing to say, and nothing to store.
  if ((await listMembers(db, account.id)).length < 2) return NextResponse.json({ alone: true, others: [], assignee: null, comments: 0 });
  const others = await pingPresence(db, account.id, threadId, actor.userId, body.data.doing);
  const conversation = await getTeamConversation(db, account.id, threadId);
  return NextResponse.json({ others, assignee: conversation?.assigneeId && conversation.assigneeId !== actor.userId ? conversation.assigneeName : null, comments: conversation?.comments ?? 0 }, { headers: { "cache-control": "no-store" } });
}
