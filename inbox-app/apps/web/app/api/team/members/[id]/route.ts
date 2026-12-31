import { changeRole, getDb, recordAudit, removeMember } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../../shared";

type Ctx = { params: Promise<{ id: string }> };

/** Change someone's role. It counts from their very next request. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ role: z.enum(["admin", "member", "viewer"]) }), "Choose admin, member or viewer.");
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return answer(await changeRole(getDb(), actor, (await params).id, body.data.role));
}

/** Remove someone from this mailbox. `handTo` takes over their open conversations. */
export async function DELETE(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ handTo: z.string().max(100).nullish() }), "Say who takes over, or nobody.");
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  const { id } = await params;
  const result = await removeMember(getDb(), actor, id, body.data.handTo);
  if (result.ok) await recordAudit(getDb(), { userId: id, kind: "team_removed", detail: { mailboxId: actor.accountId, by: actor.userId } });
  return answer(result);
}
