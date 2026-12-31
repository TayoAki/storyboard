import { deleteLabRun, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { loadRunDetail } from "@/app/lab/_data";

type Ctx = { params: Promise<{ id: string }> };

/** One run with its results, per-rule totals and backfill progress. Polled while the run is in progress. */
export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const detail = await loadRunDetail((await requireAccount()).id, (await params).id);
  return detail ? NextResponse.json(detail) : NextResponse.json({ error: "That run no longer exists" }, { status: 404 });
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const deleted = await deleteLabRun(getDb(), (await requireAccount()).id, (await params).id);
  return deleted ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That run no longer exists" }, { status: 404 });
}
