import { cancelSendDraft, getDb, getOutboxItem } from "@app/db";
import { NextResponse } from "next/server";
import { refuse, sendJson } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** "Undo send": stop a send that has not started. The draft stays as it was. 409 when it is too late. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  const db = getDb();
  const cancelled = await cancelSendDraft(db, { accountId: account.id, sendId: id });
  const send = await getOutboxItem(db, account.id, id);
  if (!send) return refuse(404, "That email was not found in the outbox.");
  if (!cancelled) return refuse(409, send.status === "cancelled" ? "This send was already cancelled." : "Too late to stop it: the email is already on its way or has been sent.", { send: sendJson(send) });
  return NextResponse.json({ ok: true, send: sendJson(send) });
}
