import { cancelNotification, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Drop a notification that has not been sent yet. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const ok = await cancelNotification(getDb(), (await requireAccount()).id, (await params).id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That notification is no longer waiting." }, { status: 409 });
}
