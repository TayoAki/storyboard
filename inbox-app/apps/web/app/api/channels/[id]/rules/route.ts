import { getChannel, getDb, setRuleChannel } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { managedRefusal, rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const schema = z.object({ ruleId: z.string().min(1).max(100), on: z.boolean() });

/** Add "notify me here" to a rule, or take it out. */
export const PUT = ruleChange(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a rule." }, { status: 400 });
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getChannel(getDb(), account.id, id))) return NextResponse.json({ error: "That channel was not found." }, { status: 404 });
  // Its own screen would overwrite the switch. Turning it off is always fine.
  const refused = parsed.data.on ? managedRefusal(account.id, parsed.data.ruleId) : null;
  if (refused) return refused;
  const result = await setRuleChannel(await rulesDb(), account.id, id, parsed.data.ruleId, parsed.data.on);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
});
