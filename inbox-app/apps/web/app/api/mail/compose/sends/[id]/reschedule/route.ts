import { getDb, getOutboxItem, rescheduleSend } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ sendAt: z.string().datetime({ offset: true }) });

/** Move a send that is still waiting to another time, at most 24 hours ahead. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "Choose a date and a time.");
  const { id } = await params;
  const account = await requireAccount();
  const db = getDb();
  if (!(await getOutboxItem(db, account.id, id))) return refuse(404, "That email was not found in the outbox.");
  const result = await rescheduleSend(db, { accountId: account.id, sendId: id, sendAfter: new Date(parsed.data.sendAt) });
  if (!result.ok) return refuse(result.code === "invalid" ? 400 : 409, result.error);
  return NextResponse.json({ ok: true, sendId: result.sendId, sendAfter: result.sendAfter?.toISOString() ?? null });
}
