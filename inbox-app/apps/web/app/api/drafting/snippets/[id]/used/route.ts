import { getDb, recordSavedReplyInsert } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { notFound, type IdCtx } from "../../../shared";

/** Count one insert by hand (a composer's "Insert a saved reply"), so the list can show how often a reply is used. */
export async function POST(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await recordSavedReplyInsert(getDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : notFound();
}
