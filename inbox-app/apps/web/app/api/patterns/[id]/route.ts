import { getDb, removePattern } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const removed = await removePattern(getDb(), (await requireAccount()).id, (await params).id);
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That pattern was already removed." }, { status: 404 });
}
