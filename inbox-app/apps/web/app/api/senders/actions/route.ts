import { applySenderAction, getDb, SenderLimitError } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  ids: z.array(z.string().min(1).max(100)).min(1).max(500),
  action: z.enum(["keep", "unsubscribe", "reset", "block", "unblock"]),
});

/**
 * Apply one choice to one or many senders. "unsubscribe" only records that
 * the user opened the unsubscribe page in their own browser: this route, like
 * the rest of the server, never requests that link.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose at least one sender and an action" }, { status: 400 });
  try {
    const result = await applySenderAction(getDb(), (await requireAccount()).id, body.data.ids, body.data.action);
    if (result.changed === 0 && result.skipped.length === 0) return NextResponse.json({ error: "Sender not found" }, { status: 404 });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof SenderLimitError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
