import { randomUUID } from "node:crypto";
import { getDb, listRules, upsertRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { parseRule } from "@/lib/rule-schema";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ rules: await listRules(getDb(), (await requireAccount()).id) });
}

/** Create a rule. It goes to the bottom of the list. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = parseRule(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, issues: parsed.issues }, { status: 400 });
  const account = await requireAccount();
  const id = `rule_${randomUUID()}`;
  try {
    await upsertRule(getDb(), account.id, { id, ...parsed.rule });
  } catch (error: any) {
    if (error?.code === "23505") return NextResponse.json({ error: "A rule with that name already exists. Choose another name." }, { status: 409 });
    throw error;
  }
  return NextResponse.json({ ok: true, id });
}
