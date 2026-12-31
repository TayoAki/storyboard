import { getDb, getTranslation, removeTranslation } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const MISSING = "That translation was not found.";

export async function GET(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const translation = await getTranslation(getDb(), (await requireAccount()).id, (await params).id);
  return translation ? NextResponse.json({ translation }, { headers: { "cache-control": "no-store" } }) : refuse(404, MISSING);
}

/** Throw the translated text away. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await removeTranslation(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, MISSING);
}
