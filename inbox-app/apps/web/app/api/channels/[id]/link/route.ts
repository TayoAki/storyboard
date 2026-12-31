import { getDb, renewLinkCode, requestLinkCheck } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";

const schema = z.object({ action: z.enum(["new_code", "check"]) });

/** Telegram: get a fresh one-time code (shown once), or look for a code that was sent to a bot Telegram cannot call us about. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That request was not understood." }, { status: 400 });
  const { id } = await params;
  const { user } = await requireSession();
  const account = await requireAccount();
  const result = parsed.data.action === "new_code" ? await renewLinkCode(getDb(), account.id, id, user.id) : { ok: await requestLinkCheck(getDb(), account.id, id) };
  return result.ok ? NextResponse.json(result) : NextResponse.json({ error: "That channel was not found." }, { status: 404 });
}
