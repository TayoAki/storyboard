import { deviceChannel, getDb, getNotifySettings, saveNotifySettings } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";

const schema = z.object({ on: z.boolean() });

/** Tell what waits for approval on one's own devices, or stop telling it there. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose on or off." }, { status: 400 });
  const db = getDb();
  const [{ user }, account] = [await requireSession(), await requireAccount()];
  const channel = await deviceChannel(db, account.id, user.id);
  if (!channel) return NextResponse.json({ error: "Turn notifications on first." }, { status: 404 });
  const settings = await getNotifySettings(db, account.id);
  // Turning it off here leaves another channel alone.
  const next = parsed.data.on ? channel.id : settings.reviewChannelId === channel.id ? null : settings.reviewChannelId;
  const result = await saveNotifySettings(db, account.id, { ...settings, reviewChannelId: next, reviewKinds: settings.reviewKinds.length ? settings.reviewKinds : ["send", "draft", "change"] });
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
