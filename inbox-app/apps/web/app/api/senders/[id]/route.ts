import { getDb, getSenderDetail } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** One sender: recent emails, the rules that matched and weekly volume. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const detail = await getSenderDetail(getDb(), (await requireAccount()).id, (await params).id);
  return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Sender not found" }, { status: 404 });
}
