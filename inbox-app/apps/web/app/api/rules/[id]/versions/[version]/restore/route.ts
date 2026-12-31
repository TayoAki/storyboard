import { restoreRuleVersion } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { managedRefusal, rulesDb } from "../../../../shared";

/** Make a rule what it was at an earlier version. Its place in the list is kept. */
export const POST = ruleChange(async (_request: Request, { params }: { params: Promise<{ id: string; version: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id, version } = await params;
  const account = await requireAccount();
  const missing = () => NextResponse.json({ error: "There is no such version of this rule." }, { status: 404 });
  if (!/^[1-9]\d{0,8}$/.test(version)) return missing();
  try {
    const result = await restoreRuleVersion(await rulesDb(), account.id, id, Number(version));
    if (result === "missing") return missing();
    if (result === "deleted") return NextResponse.json({ error: "This rule was deleted. Bring it back from the deleted rules first." }, { status: 409 });
    if (result === "managed") return managedRefusal(account.id, id)!;
    return NextResponse.json({ ok: true, changed: result === "restored" });
  } catch (error: any) {
    if (error?.code === "23505") return NextResponse.json({ error: "Another rule now has the name this version had. Rename that rule first." }, { status: 409 });
    throw error;
  }
});
