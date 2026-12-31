import { getDb, retryDead } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied } from "@/lib/account";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  await retryDead(getDb(), (await params).id);
  return NextResponse.json({ ok: true });
}
