import { getBlockRuleState, getDb, syncBlockRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Rebuild the "Unsubscribed senders" rule from the list, after it was turned off or deleted on the rules screen. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  await syncBlockRule(getDb(), account.id);
  return NextResponse.json({ ok: true, rule: await getBlockRuleState(getDb(), account.id) });
}
