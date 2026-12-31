import { reorderRules } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { rulesDb } from "../shared";

const body = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(500) });

/** Set the order rules are checked in. `ids` lists every rule of the account, first to last. */
export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send { ids: [...] } with every rule id in the new order." }, { status: 400 });
  const done = await reorderRules(await rulesDb(), (await requireAccount()).id, parsed.data.ids);
  return done ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "The list of rules changed in the meantime. Reload the page and try again." }, { status: 409 });
});
