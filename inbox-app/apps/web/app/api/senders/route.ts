import { getBlockRuleState, getDb, listSenders } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Every sender for the account, busiest first, with the state of the "Unsubscribed senders" rule. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const db = getDb();
  return NextResponse.json({ senders: await listSenders(db, account.id), rule: await getBlockRuleState(db, account.id) });
}
