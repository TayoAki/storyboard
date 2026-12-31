import { getDb, listThreads, postChatMessage } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, overDailyLimit, readBody } from "../shared";

const messageSchema = z.object({ content: z.string().trim().min(1, "Type a message").max(4000) });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ threads: await listThreads(getDb(), (await requireAccount()).id) });
}

/** Start a conversation with its first message. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, messageSchema);
  if (body.error) return body.error;
  const account = await requireAccount();
  const limited = await overDailyLimit(account.id);
  if (limited) return limited;
  const posted = await postChatMessage(getDb(), account.id, { content: body.data.content });
  if (!posted || posted === "busy") return fail("Could not start the conversation", 500);
  return NextResponse.json(posted);
}
