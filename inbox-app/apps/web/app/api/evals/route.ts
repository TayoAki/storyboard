import { createEvalRun, EVAL_MAX_SAMPLE, EVAL_SUITES, getDb, listEvalRuns, SETTINGS_LIMITS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { evalsHidden } from "@/components/evals/access";
import { devAccessDenied, requireAccount } from "@/lib/account";

const { min, max } = SETTINGS_LIMITS.confidenceThreshold;
const schema = z.object({
  suite: z.enum(EVAL_SUITES, "Choose what to measure"),
  model: z.string().trim().min(1, "Enter a model").max(SETTINGS_LIMITS.modelName.max, "That model name is too long").regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, "Enter a model id such as openai/gpt-4o-mini"),
  limit: z.number().int("Enter a whole number of cases").min(1, "Choose at least 1 case").max(EVAL_MAX_SAMPLE).nullish(),
  threshold: z.number().min(min, `The threshold must be from ${min} to ${max}`).max(max, `The threshold must be from ${min} to ${max}`).optional(),
});

export async function GET() {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ runs: await listEvalRuns(getDb(), account.id) });
}

/** Set up a run and ask the worker what it would use. Nothing is sent to a model until it is started. */
export async function POST(request: Request) {
  const denied = devAccessDenied() ?? evalsHidden();
  if (denied) return denied;
  const account = await requireAccount();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map((issue) => issue.message).join(". ") }, { status: 400 });
  return NextResponse.json({ ok: true, id: await createEvalRun(getDb(), account.id, parsed.data) });
}
