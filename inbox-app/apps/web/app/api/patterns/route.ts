import { addPattern, getDb, getRule, listRulePatterns, normalizePatternValue, suggestPatterns } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const noRule = () => NextResponse.json({ error: "That rule no longer exists." }, { status: 404 });

/** A rule's learned patterns and the suggestions worked out from its history. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const ruleId = new URL(request.url).searchParams.get("ruleId");
  if (!ruleId) return NextResponse.json({ error: "Add ?ruleId= to say which rule." }, { status: 400 });
  const account = await requireAccount();
  const db = getDb();
  if (!(await getRule(db, account.id, ruleId))) return noRule();
  const [patterns, suggestions] = await Promise.all([listRulePatterns(db, account.id, ruleId), suggestPatterns(db, account.id, ruleId)]);
  return NextResponse.json({ patterns, suggestions });
}

const body = z.object({
  ruleId: z.string().min(1).max(100),
  field: z.enum(["from", "subject"]),
  value: z.string().max(300),
  exclude: z.boolean(),
});

/** Add a pattern by hand. Adding the same sender or subject again replaces the earlier pattern. */
export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose sender or subject, and enter what to match." }, { status: 400 });
  const value = normalizePatternValue(parsed.data.field, parsed.data.value);
  if (!value.ok) return NextResponse.json({ error: value.error }, { status: 400 });
  const pattern = await addPattern(getDb(), (await requireAccount()).id, { ...parsed.data, value: value.value, source: "user" });
  return pattern ? NextResponse.json({ ok: true, pattern }) : noRule();
});
