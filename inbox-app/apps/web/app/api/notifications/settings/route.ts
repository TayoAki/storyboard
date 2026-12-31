import { getDb, getNotifySettings, REVIEW_KINDS, saveNotifySettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  quiet: z.object({ on: z.boolean(), start: z.string().max(5), end: z.string().max(5) }),
  reviewChannelId: z.string().max(100).nullable(),
  reviewKinds: z.array(z.enum(REVIEW_KINDS)).max(REVIEW_KINDS.length),
  reviewBundleMinutes: z.number().int().min(0).max(1440),
});

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ settings: await getNotifySettings(getDb(), (await requireAccount()).id) });
}

export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Some of these settings are not valid." }, { status: 400 });
  const result = await saveNotifySettings(getDb(), (await requireAccount()).id, parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
