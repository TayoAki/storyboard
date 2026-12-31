import { getDb, undoCalendarImport } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refuse } from "../../shared";

/** Take an import back: every event it added goes. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const removed = await undoCalendarImport(getDb(), (await requireAccount()).id, (await params).id);
  return removed === null ? refuse(404, "That import was not found, or was already taken back.") : NextResponse.json({ ok: true, removed });
}
