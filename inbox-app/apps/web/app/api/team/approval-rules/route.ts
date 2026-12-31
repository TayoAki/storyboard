import { addApprovalRule, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../shared";
import { APPROVAL_PROBLEM, approvalSchema } from "./schema";

/** Say who has to approve something. New ones go to the end of the list. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, approvalSchema, APPROVAL_PROBLEM);
  if (body.refused) return body.refused;
  return answer(await addApprovalRule(getDb(), (await requireAccount()).id, body.data));
}
