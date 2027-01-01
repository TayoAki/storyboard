import { correctDecision, correctionOptions, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const schema = z.object({
  /** The rule that should have been used. Null: none. */
  ruleId: z.string().min(1).max(100).nullable(),
  reach: z.enum(["sender", "domain", "once"]),
});

/** What to choose from: the rules, and who the email is from. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const options = await correctionOptions(getDb(), (await requireAccount()).id, (await params).id);
  return options ? NextResponse.json(options) : NextResponse.json({ error: "That email is no longer here." }, { status: 404 });
}

/** Say what should have happened to one email. The worker takes back what was wrong and does what is right. */
export const POST = ruleChange(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose what should have happened" }, { status: 400 });
  const result = await correctDecision(getDb(), (await requireAccount()).id, (await params).id, body.data);
  return result.ok ? NextResponse.json(result) : NextResponse.json({ error: result.message }, { status: result.code === "not_found" ? 404 : 409 });
});
