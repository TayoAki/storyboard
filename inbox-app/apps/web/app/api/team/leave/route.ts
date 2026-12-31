import { getDb, leaveTeam, recordAudit } from "@app/db";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer } from "../shared";

/** Leave the selected mailbox's team. The owner cannot, until they have handed it over. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { actor } = await requireMember();
  const result = await leaveTeam(getDb(), actor);
  if (result.ok) await recordAudit(getDb(), { userId: actor.userId, kind: "team_left", detail: { mailboxId: actor.accountId } });
  return answer(result);
}
