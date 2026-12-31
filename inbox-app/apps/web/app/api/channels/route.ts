import { createChannel, getDb, listChannels } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";

const schema = z.object({ kind: z.enum(["slack", "telegram"]), name: z.string().max(200), secret: z.string().max(500) });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ channels: await listChannels(getDb(), (await requireAccount()).id) });
}

/** Connect a channel. The address or token is stored encrypted and is not part of any answer. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose Slack or Telegram, give it a name, and paste the address or token." }, { status: 400 });
  const { user } = await requireSession();
  const result = await createChannel(getDb(), (await requireAccount()).id, { ...parsed.data, userId: user.id });
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
