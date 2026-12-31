import { getDb, getOutboxItem } from "@app/db";
import { NextResponse } from "next/server";
import { refuse, sendJson } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Where one send stands. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const send = await getOutboxItem(getDb(), (await requireAccount()).id, id);
  if (!send) return refuse(404, "That email was not found in the outbox.");
  return NextResponse.json({ send: sendJson(send) });
}
