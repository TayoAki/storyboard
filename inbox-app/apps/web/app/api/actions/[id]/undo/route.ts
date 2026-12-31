import { getDb, requestUndo } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";
import { ownsAction } from "@/lib/owned";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  if (!(await ownsAction(id))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const ok = await requestUndo(getDb(), id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This action cannot be undone" }, { status: 409 });
}
