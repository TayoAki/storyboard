import { discardComposerDraft, getDb, mailReaderFor } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Discard a draft. The worker deletes it; this cannot be undone. Refused while the draft is about to be sent. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { draftId } = await params;
  if (!draftId || draftId.length > 300) return refuse(404, "That draft was not found.");
  const account = await requireAccount();
  const db = getDb();
  const draft = await mailReaderFor(db, account).getDraft(draftId).catch(() => null);
  if (!draft) return refuse(404, "That draft was not found. It may already be gone.");
  const result = await discardComposerDraft(db, { accountId: account.id, draftId });
  if (!result.ok) return refuse(409, result.error);
  return NextResponse.json({ ok: true, batchId: result.batchId });
}
