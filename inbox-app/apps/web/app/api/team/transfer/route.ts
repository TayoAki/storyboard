import { getDb, recordAudit, transferOwnership } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.object({ userId: z.string().min(1).max(100), confirm: z.string().max(300) });

/** Hand the mailbox to someone else in the team. The address has to be typed, because only the new owner can give it back. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, "Choose the new owner and type the mailbox’s address.");
  if (body.refused) return body.refused;
  const { account, actor } = await requireMember();
  if (body.data.confirm.trim().toLowerCase() !== account.email.toLowerCase()) return NextResponse.json({ error: `Type ${account.email} to confirm.` }, { status: 400 });
  const result = await transferOwnership(getDb(), actor, body.data.userId);
  if (result.ok) await recordAudit(getDb(), { userId: actor.userId, kind: "ownership_transferred", detail: { mailboxId: account.id, to: body.data.userId } });
  return answer(result);
}
