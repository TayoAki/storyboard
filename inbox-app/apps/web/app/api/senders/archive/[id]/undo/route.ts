import { getDb, requestArchiveUndo } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Put every email a finished batch archived back in the inbox. The worker does the work. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const ok = await requestArchiveUndo(getDb(), (await requireAccount()).id, (await params).id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This batch cannot be undone right now" }, { status: 409 });
}
