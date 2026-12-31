import { getDb, getMailboxBatch, requestBatchUndo } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Queue the undo of a finished batch. The worker puts every change back. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const db = getDb();
  const account = await requireAccount();
  const { id } = await params;
  if (await requestBatchUndo(db, { accountId: account.id, batchId: id })) return NextResponse.json({ ok: true });
  const batch = await getMailboxBatch(db, account.id, id);
  if (!batch) return NextResponse.json({ error: "That change was not found." }, { status: 404 });
  const why =
    batch.status === "undone" ? "This change was already undone."
    : batch.status === "undoing" ? "This change is being undone now."
    : "This change is still being made. Try again in a moment.";
  return NextResponse.json({ error: why }, { status: 409 });
}
