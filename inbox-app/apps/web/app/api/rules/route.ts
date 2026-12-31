import { randomUUID } from "node:crypto";
import { getDb, listRules, upsertRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { parseRule } from "@/lib/rule-schema";
import { nameTaken, rulesDb } from "./shared";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ rules: await listRules(getDb(), (await requireAccount()).id) });
}

/** Create a rule. It goes to the bottom of the list. */
export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const parsed = parseRule(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, issues: parsed.issues }, { status: 400 });
  const account = await requireAccount();
  const id = `rule_${randomUUID()}`;
  try {
    await upsertRule(await rulesDb(body), account.id, { id, ...parsed.rule });
  } catch (error: any) {
    if (error?.code === "23505") return nameTaken();
    throw error;
  }
  return NextResponse.json({ ok: true, id });
});
