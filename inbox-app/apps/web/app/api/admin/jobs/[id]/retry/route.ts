import { getDb, retryJobAsOperator } from "@app/db";
import { devAccessDenied } from "@/lib/account";
import { asOperator, onlyReason } from "../../../shared";

/** Put a job that gave up back in the queue. Refused when an email could go out twice. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, onlyReason, (operator, body) => retryJobAsOperator(getDb(), operator, id, body.reason));
}
