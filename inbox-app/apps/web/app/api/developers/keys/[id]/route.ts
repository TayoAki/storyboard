import { ApiKeyError, getDb, renameApiKey, revokeApiKey, getApiKey } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Ctx = { params: Promise<{ id: string }> };
/** The key exists and works, yet was not changed: it is a colleague's, and this person is not an admin. */
const someoneElses = () => NextResponse.json({ error: "Only the person who made this key, or an admin, can change it." }, { status: 403 });
const notFound = () => NextResponse.json({ error: "That key no longer exists." }, { status: 404 });

/** Rename a key. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Give the key a name of at most 60 characters." }, { status: 400 });
  try {
    const account = await requireAccount();
    const { id } = await params;
    if (await renameApiKey(getDb(), account.id, id, body.data.name)) return NextResponse.json({ ok: true });
    return (await getApiKey(getDb(), account.id, id)) ? someoneElses() : notFound();
  } catch (error) {
    if (error instanceof ApiKeyError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}

/** Revoke a key. It stops working at once and cannot be turned back on. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const { id } = await params;
  const db = getDb();
  if (await revokeApiKey(db, account.id, id)) return NextResponse.json({ ok: true });
  const key = await getApiKey(db, account.id, id);
  if (key && !key.revokedAt) return someoneElses();
  return key ? NextResponse.json({ error: "This key was already revoked." }, { status: 409 }) : notFound();
}
