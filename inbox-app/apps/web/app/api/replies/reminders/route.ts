import { getDb, getReminderSettings, saveReminderSettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ enabled: z.boolean(), needsReplyDays: z.number(), waitingDays: z.number(), channelId: z.string().max(100).nullable() });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ settings: await getReminderSettings(getDb(), (await requireAccount()).id) });
}

export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Some of these settings are not valid." }, { status: 400 });
  const result = await saveReminderSettings(getDb(), (await requireAccount()).id, parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
