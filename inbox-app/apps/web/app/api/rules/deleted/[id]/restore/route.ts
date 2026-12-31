import { restoreDeletedRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { managedRefusal, rulesDb } from "../../../shared";

/** Bring back a deleted rule, at its old place and switched off. */
export const POST = ruleChange(async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const { id } = await params;
  const result = await restoreDeletedRule(await rulesDb(), account.id, id);
  if (result === "missing") return NextResponse.json({ error: "That deleted rule is not here. It may already have been brought back." }, { status: 404 });
  if (result === "managed") return managedRefusal(account.id, id)!;
  return NextResponse.json({ ok: true, ...result });
});
