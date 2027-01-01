import { deleteChat, getDb, readChat, saveChat } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { notFound, readBody, type IdCtx } from "../../shared";

const MOST = 500_000;
const turn = z.looseObject({ id: z.string().max(200), role: z.enum(["user", "assistant", "tool"]) });
const schema = z.object({ messages: z.array(turn).min(1).max(400) }).strict()
  .refine(({ messages }) => JSON.stringify(messages).length <= MOST, "This chat has become too long to keep. Start a new one.");
const whose = async () => { const { account, user } = await requireMember(); return { accountId: account.id, userId: user.id }; };

export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const chat = await readChat(getDb(), await whose(), (await params).id);
  return chat ? NextResponse.json(chat, { headers: { "cache-control": "no-store" } }) : notFound();
}

/** Keep a chat as it stands. Its name is the first thing the person said. */
export async function PUT(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  if (!/^[\w-]{8,80}$/.test(id)) return notFound();
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const first = body.data.messages.find((message) => message.role === "user")?.content;
  const title = (typeof first === "string" ? first.replace(/\s+/g, " ").trim().slice(0, 80) : "") || "Chat";
  return (await saveChat(getDb(), await whose(), { id, title, messages: body.data.messages })) ? NextResponse.json({ ok: true }) : notFound();
}

export async function DELETE(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteChat(getDb(), await whose(), (await params).id)) ? NextResponse.json({ ok: true }) : notFound();
}
