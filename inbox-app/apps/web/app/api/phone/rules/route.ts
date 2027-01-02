import { deviceChannel, getDb, setRuleChannel } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { managedRefusal, rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const schema = z.object({ ruleId: z.string().min(1).max(100), on: z.boolean() });

/** Have a rule notify one's own devices, or take it out. Like /api/channels/[id]/rules, but in every plan. */
export const PUT = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a rule." }, { status: 400 });
  const [{ user }, account] = [await requireSession(), await requireAccount()];
  const channel = await deviceChannel(getDb(), account.id, user.id);
  if (!channel) return NextResponse.json({ error: "Turn notifications on first." }, { status: 404 });
  const refused = parsed.data.on ? managedRefusal(account.id, parsed.data.ruleId) : null;
  if (refused) return refused;
  const result = await setRuleChannel(await rulesDb(), account.id, channel.id, parsed.data.ruleId, parsed.data.on);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
});
