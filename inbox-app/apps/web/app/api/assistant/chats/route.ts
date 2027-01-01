import { getDb, listChats } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireMember } from "@/lib/account";

/** This person's chats, the newest first. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  return NextResponse.json({ chats: await listChats(getDb(), { accountId: account.id, userId: user.id }) }, { headers: { "cache-control": "no-store" } });
}
