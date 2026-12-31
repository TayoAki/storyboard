import { getDb, getMailboxBatch } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Progress of one batch of changes, with the outcome of every item. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const batch = await getMailboxBatch(getDb(), (await requireAccount()).id, (await params).id);
  if (!batch) return NextResponse.json({ error: "That change was not found." }, { status: 404 });
  return NextResponse.json({ batch }, { headers: { "cache-control": "no-store" } });
}
