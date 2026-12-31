import { getChannel, getDb, queueTest } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Queue a test message. The worker sends it within moments, even in quiet hours. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  const channel = await getChannel(getDb(), account.id, id);
  if (!channel) return NextResponse.json({ error: "That channel was not found." }, { status: 404 });
  if (!channel.linked) return NextResponse.json({ error: "Link a chat first." }, { status: 409 });
  const queued = await queueTest(getDb(), account.id, id);
  return queued ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "A test is already on its way." }, { status: 409 });
}
