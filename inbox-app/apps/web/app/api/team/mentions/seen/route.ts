import { getDb, seeMentions } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { readBody } from "../../shared";

/** Mark the caller's own mentions as read: in one conversation, or all of them. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ threadId: z.string().max(300).optional() }), "Say which conversation, or none for all.");
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return NextResponse.json({ ok: true, seen: await seeMentions(getDb(), actor.accountId, actor.userId, body.data.threadId) });
}
