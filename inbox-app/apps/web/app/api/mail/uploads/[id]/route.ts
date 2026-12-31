import { getDb, removeUpload } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Forget an uploaded file that is not on a draft yet. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await removeUpload(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, "That file is no longer here.");
}
