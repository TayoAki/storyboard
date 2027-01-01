import { RULE_TEMPLATES } from "@app/core";
import { setUpStarters } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const schema = z.object({ templates: z.array(z.enum(RULE_TEMPLATES.map((template) => template.id))).max(RULE_TEMPLATES.length), cold: z.boolean() }).strict();

/** Turn on the chosen starter rules and try them on the newest mail, without changing any of it. */
export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose from the starter rules." }, { status: 400 });
  const account = await requireAccount();
  return NextResponse.json({ ok: true, ...(await setUpStarters(await rulesDb(), account.id, parsed.data)) });
});
