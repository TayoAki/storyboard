import { getDb, latestProjectRun, requestProjectSuggestions } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** The list of projects the AI is making, or made last. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ run: await latestProjectRun(getDb(), (await requireAccount()).id, "suggest") }, { headers: { "cache-control": "no-store" } });
}
/** Ask for a list. Nothing is made or filed until the person says so. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ ok: true, ...(await requestProjectSuggestions(getDb(), (await requireAccount()).id)) });
}
