import { getDb, moveApprovalRule, removeApprovalRule, updateApprovalRule } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../shared";
import { APPROVAL_PROBLEM, approvalSchema } from "../schema";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, approvalSchema, APPROVAL_PROBLEM);
  if (body.refused) return body.refused;
  return answer(await updateApprovalRule(getDb(), (await requireAccount()).id, (await params).id, body.data));
}

/** Move it up or down: the first one that fits an action decides. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ move: z.enum(["up", "down"]) }), "Move it up or down.");
  if (body.refused) return body.refused;
  return answer(await moveApprovalRule(getDb(), (await requireAccount()).id, (await params).id, body.data.move));
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await removeApprovalRule(getDb(), (await requireAccount()).id, (await params).id));
}
