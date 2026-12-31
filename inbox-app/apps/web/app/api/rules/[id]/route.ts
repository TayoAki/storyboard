import { getDb, getRule, updateRule } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { parseRule } from "@/lib/rule-schema";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "That rule no longer exists." }, { status: 404 });

export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const rule = await getRule(getDb(), (await requireAccount()).id, (await params).id);
  return rule ? NextResponse.json({ rule }) : notFound();
}

/** Replace the whole rule. Checked with the same schema as creating one. Its place in the list is kept. */
export async function PUT(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = parseRule(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, issues: parsed.issues }, { status: 400 });
  const { id } = await params;
  try {
    const updated = await updateRule(getDb(), (await requireAccount()).id, id, parsed.rule);
    return updated ? NextResponse.json({ ok: true, id }) : notFound();
  } catch (error: any) {
    if (error?.code === "23505") return NextResponse.json({ error: "A rule with that name already exists. Choose another name." }, { status: 409 });
    throw error;
  }
}

/** Turn a rule on or off. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.object({ enabled: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Send { enabled: true } or { enabled: false }." }, { status: 400 });
  const rows = await getDb().query("update rules set enabled = $3 where id = $1 and mail_account_id = $2 returning id", [(await params).id, (await requireAccount()).id, body.data.enabled]);
  return rows.length ? NextResponse.json({ ok: true }) : notFound();
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const rows = await getDb().query("delete from rules where id = $1 and mail_account_id = $2 returning id", [(await params).id, (await requireAccount()).id]);
  return rows.length ? NextResponse.json({ ok: true }) : notFound();
}
