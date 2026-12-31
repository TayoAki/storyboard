import { getDb, postChatMessage } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, notFound, overDailyLimit, readBody, type IdCtx } from "../../../shared";

const schema = z.object({ content: z.string().trim().min(1, "Type a message").max(4000) });

/** Add a message to a conversation and queue the assistant's reply. */
export async function POST(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const account = await requireAccount();
  const limited = await overDailyLimit(account.id);
  if (limited) return limited;
  const posted = await postChatMessage(getDb(), account.id, { threadId: (await params).id, content: body.data.content });
  if (posted === null) return notFound();
  if (posted === "busy") return fail("The assistant is still answering your last message.", 409);
  return NextResponse.json(posted);
}
