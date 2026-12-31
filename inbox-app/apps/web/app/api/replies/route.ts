import { getDb, getReplySettings, listOpenReplyThreads } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Every open conversation: needs my reply, waiting on them, or not yet checked. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const db = getDb();
  const [threads, settings] = await Promise.all([listOpenReplyThreads(db, account.id), getReplySettings(db, account.id)]);
  return NextResponse.json({ threads, settings });
}
