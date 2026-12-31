import { getDb, removeCalendarConnection, requestCalendarSync } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refuse } from "../../shared";

/** Read the outside calendar again now. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const queued = await requestCalendarSync(getDb(), (await requireAccount()).id, (await params).id);
  return queued ? NextResponse.json({ ok: true }) : refuse(404, "That connection was not found.");
}

/** Forget the connection, its key and the copies of its events. Nothing changes at the service. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const removed = await removeCalendarConnection(getDb(), (await requireAccount()).id, (await params).id);
  return removed ? NextResponse.json({ ok: true }) : refuse(404, "That connection was not found.");
}
