import { getDb, requestWatchNow } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Look at the mailbox now instead of at the next regular time. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const queued = await requestWatchNow(getDb(), (await requireAccount()).id);
  return queued ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Watching is off. Turn it on first." }, { status: 409 });
}
