import { getDb, getStep, removeStep, saveStep } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { answer, missing, NOT_UNDERSTOOD, readBody, refused, stepValues, type Ctx } from "../../_lib";

const schema = z.object({ name: z.string().max(200), values: stepValues }).strict();

export const PUT = ruleChange(async (request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { id } = await params;
  const account = await requireAccount();
  const step = await getStep(getDb(), account.id, id);
  if (!step) return missing("step");
  return answer(await saveStep(getDb(), account.id, { ...body, toolId: step.toolId }, id));
});

export const DELETE = ruleChange(async (_request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getStep(getDb(), account.id, id))) return missing("step");
  const result = await removeStep(getDb(), account.id, id);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
});
