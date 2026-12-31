import { getDb, requestTestDigest } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/**
 * Queue one test digest. Takes no input: the worker sends it to the account's
 * own address, read from the account row.
 */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const result = await requestTestDigest(getDb(), account);
  return result.ok ? NextResponse.json({ ok: true, id: result.id, recipient: account.email }) : NextResponse.json({ error: result.reason }, { status: 409 });
}
