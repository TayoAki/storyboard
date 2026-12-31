import { getDb, requestFollowUp } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Ask the worker to write a follow-up and save it as a draft. Nothing is sent. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  const result = await requestFollowUp(getDb(), account.id, id);
  return result.ok ? NextResponse.json({ ok: true, id: result.id }) : NextResponse.json({ error: result.error }, { status: 409 });
}
