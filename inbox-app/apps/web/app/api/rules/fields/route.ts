import { getDb, getRule, limitField, ruleLockProblem, updateRule } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { parseRule } from "@/lib/rule-schema";
import { managedRefusal, rulesDb } from "../shared";

const schema = z.object({
  ruleId: z.string().min(1).max(100), type: z.string().min(1).max(40), param: z.string().min(1).max(40), template: z.string().min(1).max(5000),
  allowed: z.array(z.string().trim().min(1).max(60)).max(50),
});

/** Limit one "{{…}}" field of a rule to a list of values, or lift the limit with an empty list. The rest of the rule stays as it is. */
export const PUT = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Send the rule, its field and a list of at most 50 values of up to 60 characters." }, { status: 400 });
  const { account, actor } = await requireMember();
  const { ruleId, allowed, ...field } = body.data;
  const refused = managedRefusal(account.id, ruleId);
  if (refused) return refused;
  // The rule is named in the body, where the lock check in proxy.ts cannot see it.
  const locked = await ruleLockProblem(getDb(), actor, ruleId);
  if (locked) return NextResponse.json({ error: locked }, { status: 403 });
  const rule = await getRule(getDb(), account.id, ruleId);
  if (!rule) return NextResponse.json({ error: "That rule no longer exists." }, { status: 404 });
  const limited = limitField(rule.actions, field, allowed);
  if (!limited.ok) return NextResponse.json({ error: limited.message }, { status: 409 });
  // The same checks as saving the rule in the builder.
  const parsed = parseRule({ ...rule, actions: limited.actions }, rule);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, issues: parsed.issues }, { status: 400 });
  await updateRule(await rulesDb(), account.id, ruleId, parsed.rule);
  return NextResponse.json({ ok: true });
});
