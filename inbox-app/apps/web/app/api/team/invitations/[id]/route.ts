import { getDb, revokeInvitation } from "@app/db";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer } from "../../shared";

/** Withdraw an invitation. Its link stops working at once. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { actor } = await requireMember();
  return answer(await revokeInvitation(getDb(), actor, (await params).id));
}
