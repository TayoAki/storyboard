import { getDb, listSteps, saveStep } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { answer, NOT_UNDERSTOOD, readBody, refused, stepValues } from "../_lib";

const schema = z.object({ name: z.string().max(200), toolId: z.string().max(100), values: stepValues }).strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ steps: await listSteps(getDb(), (await requireAccount()).id) });
}

export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  return answer(await saveStep(getDb(), (await requireAccount()).id, body));
});
