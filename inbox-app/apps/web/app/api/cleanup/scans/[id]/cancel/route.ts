import { cancelCleanupScan, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Stop a preview that is still running. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const stopped = await cancelCleanupScan(getDb(), { accountId: (await requireAccount()).id, scanId: (await params).id });
  return stopped ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "There is no running preview to stop" }, { status: 409 });
}
