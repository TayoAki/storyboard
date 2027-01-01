import { BROWSE_LIMITS } from "@app/core";
import { getDb, listBrowserRuns, loadEngineSettings, startBrowserRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { browserAvailable } from "@/lib/companion/browser";

export const dynamic = "force-dynamic";
const schema = z.strictObject({ goal: z.string().trim().min(3).max(BROWSE_LIMITS.goal) });

/** One's own browser tasks, newest first. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  return NextResponse.json({ runs: await listBrowserRuns(getDb(), account.id, user.id) }, { headers: { "cache-control": "no-store" } });
}

/** Give the AI's web browser a task. The worker does it; the browser gets this text and nothing else. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Say in a sentence or two what to look for." }, { status: 400 });
  const { account, user } = await requireMember();
  if (!browserAvailable()) return NextResponse.json({ error: "No browser is set up on this server yet." }, { status: 503 });
  const db = getDb();
  const settings = await loadEngineSettings(db, account.id, { classifyModel: "", draftModel: "" });
  if (settings.overBudgetWhy) return NextResponse.json({ error: `${settings.overBudgetWhy}.` }, { status: 429 });
  const result = await startBrowserRun(db, account.id, user.id, body.data.goal);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.code === "limit" ? 429 : result.code === "busy" ? 409 : 400 });
  return NextResponse.json({ id: result.id });
}
