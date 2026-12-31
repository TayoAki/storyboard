import { duplicateRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { rulesDb } from "../../shared";

/** Copy a rule. The copy is placed just below the original and starts switched off. */
export const POST = ruleChange(async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const copy = await duplicateRule(await rulesDb(), (await requireAccount()).id, (await params).id);
  return copy ? NextResponse.json({ ok: true, id: copy.id, name: copy.name }) : NextResponse.json({ error: "That rule no longer exists." }, { status: 404 });
});
