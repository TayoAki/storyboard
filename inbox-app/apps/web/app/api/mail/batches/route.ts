import { getDb, listMailboxBatches, OPENED_CAPTION } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** The latest changes made by hand, newest first. The "mark read" from opening a conversation is left out. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const batches = await listMailboxBatches(getDb(), (await requireAccount()).id, 80);
  return NextResponse.json({ batches: batches.filter((batch) => batch.label !== OPENED_CAPTION).slice(0, 20) }, { headers: { "cache-control": "no-store" } });
}
