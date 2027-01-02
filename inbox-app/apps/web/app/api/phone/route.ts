import { may } from "@app/core";
import { addDevice, deviceChannel, getDb, queueTest, removeDevice } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount, requireSession } from "@/lib/account";
import { describeUserAgent } from "@/lib/auth/policy";

const on = z.union([z.object({ subscription: z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }) }), z.object({ test: z.literal(true) })]);
const off = z.union([z.object({ id: z.string().min(1).max(100) }), z.object({ endpoint: z.string().min(1).max(1000) })]);

/** Show notifications about this mailbox on the browser that asks, or send a test to one's devices. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = on.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "The browser’s answer was not understood." }, { status: 400 });
  const [session, account] = [await requireSession(), await requireAccount()];
  const db = getDb();
  if ("test" in parsed.data) {
    const channel = await deviceChannel(db, account.id, session.user.id);
    if (!channel) return NextResponse.json({ error: "Turn notifications on first." }, { status: 404 });
    return (await queueTest(db, account.id, channel.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "A test is already on its way." }, { status: 409 });
  }
  const result = await addDevice(db, { accountId: account.id, userId: session.user.id, sessionId: session.id, label: describeUserAgent(request.headers.get("user-agent")), subscription: parsed.data.subscription, approvals: may(session.mailbox, "mailbox") });
  return NextResponse.json(result.ok ? { ok: true } : result, { status: result.ok ? 200 : 400 });
}

/** Stop on one of one's own devices. */
export async function DELETE(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = off.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say which device." }, { status: 400 });
  const [{ user }, account] = [await requireSession(), await requireAccount()];
  return (await removeDevice(getDb(), account.id, user.id, parsed.data)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That device is not switched on." }, { status: 404 });
}
