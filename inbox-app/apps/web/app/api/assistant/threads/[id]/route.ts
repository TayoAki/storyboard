import { deleteThread, getDb, getThread, listMessages, renameThread } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { notFound, readBody, type IdCtx } from "../../shared";

/** One conversation with its messages and suggestions. Polled while a reply is being written. */
export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const thread = await getThread(db, (await requireAccount()).id, (await params).id);
  if (!thread) return notFound();
  return NextResponse.json({ thread, messages: await listMessages(db, thread.id) });
}

const schema = z.object({ title: z.string().trim().min(1, "Give the conversation a name").max(80) });

export async function PATCH(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const done = await renameThread(getDb(), (await requireAccount()).id, (await params).id, body.data.title);
  return done ? NextResponse.json({ ok: true }) : notFound();
}

export async function DELETE(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await deleteThread(getDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : notFound();
}
