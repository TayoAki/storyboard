import { getDb, getDraftCleanup, listAiDrafts, requestDraftRemoval, requestDraftScan, saveDraftCleanup } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const settings = z.object({ enabled: z.boolean(), days: z.number() });
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("scan") }),
  z.object({ action: z.literal("delete"), ids: z.array(z.string().max(100)).min(1).max(500) }),
]);

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const [current, drafts] = await Promise.all([getDraftCleanup(getDb(), account.id), listAiDrafts(getDb(), account.id)]);
  return NextResponse.json({ settings: current, drafts });
}

/** How old is old, and whether to delete once a day without asking. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = settings.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a whole number of days from 1 to 365." }, { status: 400 });
  const result = await saveDraftCleanup(getDb(), (await requireAccount()).id, parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

/** Look for old drafts, or delete some that were found. The worker checks each again before it deletes. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = action.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose at least one draft." }, { status: 400 });
  const account = await requireAccount();
  if (parsed.data.action === "scan") {
    return (await requestDraftScan(getDb(), account.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Already looking." }, { status: 409 });
  }
  const count = await requestDraftRemoval(getDb(), account.id, parsed.data.ids);
  return count > 0 ? NextResponse.json({ ok: true, count }) : NextResponse.json({ error: "Those drafts can no longer be deleted from here." }, { status: 409 });
}
