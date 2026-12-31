import { changeConversation, CONVERSATION_STATUSES, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "../../shared";

const schema = z.object({
  threadIds: z.array(z.string().min(1).max(300)).min(1).max(100),
  change: z.object({ assigneeId: z.string().min(1).max(100).nullable(), status: z.enum(CONVERSATION_STATUSES) }).partial().strict().refine((value) => value.assigneeId !== undefined || value.status !== undefined),
});

/** The same change to several conversations on the team's list. Each succeeds or fails on its own. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, "Choose up to 100 conversations and what to change.");
  if (body.refused) return body.refused;
  const account = await requireAccount();
  let done = 0;
  let problem: string | null = null;
  for (const threadId of new Set(body.data.threadIds)) {
    const result = await changeConversation(getDb(), account.id, threadId, body.data.change);
    if (result.ok) done++;
    else problem ??= result.error;
  }
  if (done === 0) return NextResponse.json({ error: problem ?? "Nothing was changed." }, { status: 409 });
  return NextResponse.json({ ok: problem === null, done, problem });
}
