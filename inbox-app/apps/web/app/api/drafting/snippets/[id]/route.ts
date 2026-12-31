import { deleteSavedReply, getDb, getSavedReply, setSavedReplyArchived, updateSavedReply } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, notFound, readBody, replyJson, replySchema, type IdCtx } from "../../shared";

export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const reply = await getSavedReply(getDb(), (await requireAccount()).id, (await params).id);
  return reply ? NextResponse.json({ snippet: replyJson(reply) }) : notFound();
}

export async function PUT(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, replySchema);
  if (body.error) return body.error;
  const reply = await updateSavedReply(getDb(), (await requireAccount()).id, (await params).id, body.data);
  return reply ? NextResponse.json({ snippet: replyJson(reply) }) : notFound();
}

const archiveSchema = z.object({ archived: z.boolean() });

/** Archive a reply, or bring it back. An archived reply is not offered anywhere and not given to drafts. */
export async function PATCH(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, archiveSchema);
  if (body.error) return body.error;
  const done = await setSavedReplyArchived(getDb(), (await requireAccount()).id, (await params).id, body.data.archived);
  return done ? NextResponse.json({ ok: true }) : notFound();
}

/** Delete for good. Only an archived reply can be deleted. */
export async function DELETE(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const { id } = await params;
  const reply = await getSavedReply(db, account.id, id);
  if (!reply) return notFound();
  if (!reply.archivedAt) return fail("Archive the reply first. Only an archived reply can be deleted.", 409);
  await deleteSavedReply(db, account.id, id);
  return NextResponse.json({ ok: true });
}
