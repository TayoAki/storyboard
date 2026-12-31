import { getDb, sampleStatus } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const schema = z.object({ messageId: z.string().min(1).max(200) });

/** What happened to the test email sent during setup. Polled by the onboarding screen. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse({ messageId: new URL(request.url).searchParams.get("messageId") });
  if (!parsed.success) return NextResponse.json({ error: "Missing messageId" }, { status: 400 });
  const account = await requireAccount();
  return NextResponse.json(await sampleStatus(getDb(), account.id, parsed.data.messageId), { headers: { "cache-control": "no-store" } });
}
