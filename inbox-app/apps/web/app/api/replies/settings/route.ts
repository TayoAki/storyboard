import { getDb, getReplySettings, normalizeNeverTrackEntry, saveReplySettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  overdueDays: z.number().int().min(1).max(60),
  neverTrack: z.array(z.string().max(200)).max(500),
});

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ settings: await getReplySettings(getDb(), (await requireAccount()).id) });
}

export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Overdue must be between 1 and 60 days." }, { status: 400 });
  const bad = parsed.data.neverTrack.find((entry) => normalizeNeverTrackEntry(entry) === null);
  if (bad !== undefined) return NextResponse.json({ error: `“${bad}” is not an email address or an @domain.` }, { status: 400 });
  const account = await requireAccount();
  return NextResponse.json({ ok: true, settings: await saveReplySettings(getDb(), account.id, parsed.data) });
}
