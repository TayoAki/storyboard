import { restoreDeletedRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { MANAGED, rulesDb } from "../../../shared";

/** Bring back a deleted rule, at its old place and switched off. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const result = await restoreDeletedRule(await rulesDb(), (await requireAccount()).id, (await params).id);
  if (result === "missing") return NextResponse.json({ error: "That deleted rule is not here. It may already have been brought back." }, { status: 404 });
  if (result === "managed") return NextResponse.json({ error: MANAGED }, { status: 409 });
  return NextResponse.json({ ok: true, ...result });
}
