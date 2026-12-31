import { duplicateSavedReply, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { limitResponse, notFound, replyJson, type IdCtx } from "../../../shared";

/** Copy a saved reply; the copy sits right after the original. */
export async function POST(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  try {
    const copy = await duplicateSavedReply(getDb(), (await requireAccount()).id, (await params).id);
    return copy ? NextResponse.json({ snippet: replyJson(copy) }) : notFound();
  } catch (error) {
    return limitResponse(error);
  }
}
