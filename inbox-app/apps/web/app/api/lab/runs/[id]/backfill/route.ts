import { getDb, getLabRun, requestLabBackfill } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Ctx = { params: Promise<{ id: string }> };

/**
 * "Apply to these emails": queue the normal processing job for the run's
 * matched emails that have no decision yet. The worker does the rest, under
 * the same policy as live mail.
 */
export async function POST(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const run = await getLabRun(db, account.id, (await params).id);
  if (!run) return NextResponse.json({ error: "That run no longer exists" }, { status: 404 });
  const result = await requestLabBackfill(db, account.id, run);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
  return NextResponse.json({ ok: true, queued: result.queued });
}
