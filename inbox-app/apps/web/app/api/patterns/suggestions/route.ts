import { acceptSuggestion, dismissSuggestion, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const body = z.object({
  ruleId: z.string().min(1).max(100),
  value: z.string().min(3).max(300),
  exclude: z.boolean(),
  decision: z.enum(["accept", "dismiss"]),
});

/**
 * Accept or dismiss a suggested pattern. The server works the suggestion out
 * again from history, so only a suggestion that really exists can be accepted.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say which suggestion, and whether to accept or dismiss it." }, { status: 400 });
  const { decision, ...ref } = parsed.data;
  const account = await requireAccount();
  const gone = () => NextResponse.json({ error: "That suggestion is no longer available. It may already have been handled." }, { status: 409 });
  if (decision === "dismiss") return (await dismissSuggestion(getDb(), account.id, ref)) ? NextResponse.json({ ok: true }) : gone();
  const pattern = await acceptSuggestion(getDb(), account.id, ref);
  return pattern ? NextResponse.json({ ok: true, pattern }) : gone();
}
