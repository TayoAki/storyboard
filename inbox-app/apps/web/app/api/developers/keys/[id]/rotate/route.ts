import { ApiKeyError, getApiKey, getDb, rotateApiKey } from "@app/db";
import { NextResponse } from "next/server";
import { toKeyView } from "@/components/developers/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { confirmFirst } from "@/lib/security/person";

/** Replace a key with a new one of the same name and scopes. The old key stops working at once; the new one is sent this one time. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const unconfirmed = await confirmFirst();
  if (unconfirmed) return unconfirmed;
  const { id } = await params;
  const db = getDb();
  try {
    const made = await rotateApiKey(db, account.id, id);
    if (made) return NextResponse.json({ ok: true, key: toKeyView(made.key), token: made.token }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ApiKeyError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
  const key = await getApiKey(db, account.id, id);
  if (key && !key.revokedAt) return NextResponse.json({ error: "Only the person who made this key, or an admin, can replace it." }, { status: 403 });
  return key
    ? NextResponse.json({ error: "A revoked key cannot be replaced. Make a new key instead." }, { status: 409 })
    : NextResponse.json({ error: "That key no longer exists." }, { status: 404 });
}
