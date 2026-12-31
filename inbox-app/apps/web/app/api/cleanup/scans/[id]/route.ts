import { getCleanupBreakdown, getCleanupScan, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Where a preview stands and, once it has matches, how they break down by sender and by age. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const scan = await getCleanupScan(db, account.id, (await params).id);
  if (!scan) return NextResponse.json({ error: "Preview not found" }, { status: 404 });
  return NextResponse.json({ scan, breakdown: await getCleanupBreakdown(db, account.id, scan.id) });
}
