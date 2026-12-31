import { getDb, saveWatchSettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ enabled: z.boolean(), autoLearn: z.boolean() });

/** Watch the mailbox for the user's own changes or not, and whether suggestions apply themselves. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say whether to watch, and whether to learn automatically." }, { status: 400 });
  await saveWatchSettings(getDb(), await requireAccount(), parsed.data);
  return NextResponse.json({ ok: true });
}
