import { fillToolSamples, getDb, removeToolSamples } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refused } from "../_lib";

/** Sandbox mailboxes only: made-up connections, calls and webhooks to look at. None of them can be called. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await fillToolSamples(getDb(), await requireAccount());
  return result.ok ? NextResponse.json(result) : refused(result.error, 409);
}

export async function DELETE() {
  const denied = devAccessDenied();
  if (denied) return denied;
  await removeToolSamples(getDb(), (await requireAccount()).id);
  return NextResponse.json({ ok: true });
}
