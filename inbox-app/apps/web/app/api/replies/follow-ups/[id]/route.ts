import { dismissFollowUp, getDb, requestFollowUpUndo } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ action: z.enum(["undo", "dismiss"]) });

/** Undo a follow-up draft (the worker deletes it from the mailbox), or clear one that failed. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That request was not understood." }, { status: 400 });
  const account = await requireAccount();
  const ok = parsed.data.action === "undo" ? await requestFollowUpUndo(getDb(), account.id, id) : await dismissFollowUp(getDb(), account.id, id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That draft can no longer be changed from here." }, { status: 409 });
}
