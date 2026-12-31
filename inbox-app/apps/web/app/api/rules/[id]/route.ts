import { deleteRule, getDb, getRule, setRuleEnabled, updateRule } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { parseRule } from "@/lib/rule-schema";
import { managedRefusal, nameTaken, rulesDb } from "../shared";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "That rule no longer exists." }, { status: 404 });

export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const rule = await getRule(getDb(), (await requireAccount()).id, (await params).id);
  return rule ? NextResponse.json({ rule }) : notFound();
}

/** Replace the whole rule. Checked with the same schema as creating one. Its place in the list is kept. */
export const PUT = ruleChange(async (request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const { id } = await params;
  const account = await requireAccount();
  const parsed = parseRule(body, (await getRule(getDb(), account.id, id)) ?? undefined);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, issues: parsed.issues }, { status: 400 });
  const refused = managedRefusal(account.id, id);
  if (refused) return refused;
  try {
    const updated = await updateRule(await rulesDb(body), account.id, id, parsed.rule);
    return updated ? NextResponse.json({ ok: true, id }) : notFound();
  } catch (error: any) {
    if (error?.code === "23505") return nameTaken();
    throw error;
  }
});

/** Turn a rule on or off. */
export const PATCH = ruleChange(async (request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const sent = await request.json().catch(() => null);
  const body = z.object({ enabled: z.boolean() }).safeParse(sent);
  if (!body.success) return NextResponse.json({ error: "Send { enabled: true } or { enabled: false }." }, { status: 400 });
  const done = await setRuleEnabled(await rulesDb(sent), (await requireAccount()).id, (await params).id, body.data.enabled);
  return done ? NextResponse.json({ ok: true }) : notFound();
});

/** Delete a rule. It can be brought back from the deleted rules (see ../deleted). */
export const DELETE = ruleChange(async (_request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await deleteRule(await rulesDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : notFound();
});
