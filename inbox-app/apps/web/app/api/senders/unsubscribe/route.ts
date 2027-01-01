import { getDb, startUnsubscribe, SenderLimitError } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(500) });

/**
 * Unsubscribe from one or many senders. The worker asks those that can be
 * asked; the answer lists the ones a person has to finish on a page, and the
 * ones that offer no way out, whose new mail now skips the inbox.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose at least one sender" }, { status: 400 });
  try {
    const started = await startUnsubscribe(getDb(), await requireAccount(), body.data.ids);
    if (started.asked.length + started.needYou.length + started.stopped.length === 0) return NextResponse.json({ error: "Sender not found" }, { status: 404 });
    return NextResponse.json({ ok: true, ...started });
  } catch (error) {
    if (error instanceof SenderLimitError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
