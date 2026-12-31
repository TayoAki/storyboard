import { API_SCOPES, ApiKeyError, createApiKey, getDb, listApiKeys } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { toKeyView } from "@/components/developers/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { confirmFirst } from "@/lib/security/person";

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.array(z.enum(API_SCOPES)).min(1).max(API_SCOPES.length),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
});

/** The account's API keys. Never the keys themselves: only their names, prefixes and use. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ keys: (await listApiKeys(getDb(), account.id)).map(toKeyView) });
}

/** Make a key. The answer is the only time the key itself (`token`) is sent. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = createSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Give the key a name and choose at least one thing it may do." }, { status: 400 });
  const account = await requireAccount();
  const unconfirmed = await confirmFirst();
  if (unconfirmed) return unconfirmed;
  try {
    const made = await createApiKey(getDb(), account.id, { name: body.data.name, scopes: body.data.scopes, expiresAt: body.data.expiresAt ? new Date(body.data.expiresAt) : null });
    return NextResponse.json({ ok: true, key: toKeyView(made.key), token: made.token }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ApiKeyError) return NextResponse.json({ error: error.message }, { status: error.code === "limit" ? 409 : 400 });
    throw error;
  }
}
