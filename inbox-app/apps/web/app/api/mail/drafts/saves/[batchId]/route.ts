import { getComposerSave, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Where a save or a discard stands: queued, working, done or failed, and the draft's id once it exists. */
export async function GET(_request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { batchId } = await params;
  const status = await getComposerSave(getDb(), (await requireAccount()).id, batchId);
  if (!status) return refuse(404, "That save was not found.");
  return NextResponse.json({ status: status.status, kind: status.kind, draftId: status.draftId, error: status.error });
}
