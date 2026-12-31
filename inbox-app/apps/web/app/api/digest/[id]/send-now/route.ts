import { getDb, getDigestDefinition, requestTestDigest } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/**
 * Queue one test copy of a digest. Reads nothing from the body: the worker
 * sends it to the account's own address, read from the account row.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const digest = await getDigestDefinition(db, account.id, (await params).id);
  if (!digest) return NextResponse.json({ error: "This digest no longer exists." }, { status: 404 });
  const result = await requestTestDigest(db, account, digest);
  return result.ok ? NextResponse.json({ ok: true, id: result.id, recipient: account.email }) : NextResponse.json({ error: result.reason }, { status: 409 });
}
