import { deleteDayHours, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { refuse } from "../../shared";

/** Put a date back to the usual hours. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const done = await deleteDayHours(getDb(), (await requireAccount()).id, (await params).id);
  return done ? NextResponse.json({ ok: true }) : refuse(404, "That date was not found.");
}
