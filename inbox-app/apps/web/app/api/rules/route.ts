import { randomUUID } from "node:crypto";
import { getDb, listRules, upsertRule } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleSchema } from "@/lib/rule-schema";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ rules: await listRules(getDb(), (await requireAccount()).id) });
}

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = ruleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((issue) => issue.message).join(". ") }, { status: 400 });
  const account = await requireAccount();
  const id = `rule_${randomUUID()}`;
  try {
    await upsertRule(getDb(), account.id, { id, ...parsed.data, instructions: parsed.data.instructions || null, leadSource: parsed.data.leadSource ?? null });
  } catch (error: any) {
    if (error?.code === "23505") return NextResponse.json({ error: "A rule with that name already exists" }, { status: 409 });
    throw error;
  }
  return NextResponse.json({ ok: true, id });
}
