import { getDb, getOutboxItem, resolveUnknownSend, SEND_RESOLUTIONS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ outcome: z.enum(SEND_RESOLUTIONS as [string, ...string[]]) });

/**
 * Answer for a send that was interrupted and may or may not have gone out:
 * "sent", "not_sent_keep" or "not_sent_resend". Only the last one sends, and
 * only once. An answer cannot be changed.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "Choose one of the answers.");
  const { id } = await params;
  const account = await requireAccount();
  const db = getDb();
  if (!(await getOutboxItem(db, account.id, id))) return refuse(404, "That email was not found in the outbox.");
  const result = await resolveUnknownSend(db, { accountId: account.id, sendId: id, outcome: parsed.data.outcome as (typeof SEND_RESOLUTIONS)[number] });
  if (!result.ok) return refuse(409, result.error);
  return NextResponse.json({ ok: true, resolution: result.resolution, resentAs: result.resentAs });
}
