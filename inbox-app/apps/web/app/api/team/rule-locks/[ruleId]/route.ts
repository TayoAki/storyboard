import { getDb, lockRule, unlockRule } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../shared";

type Ctx = { params: Promise<{ ruleId: string }> };

/** Lock a rule: from now on only the owner and admins can change, switch off or delete it. */
export async function PUT(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ reason: z.string().max(200).nullish() }), "The reason can have at most 200 characters.");
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return answer(await lockRule(getDb(), actor, (await params).ruleId, body.data.reason));
}
export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { actor } = await requireMember();
  return answer(await unlockRule(getDb(), actor, (await params).ruleId));
}
