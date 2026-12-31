import { getDb, ingestMessageEvent } from "@app/db";
import { verifyComposioWebhook } from "@app/mail";
import { NextResponse } from "next/server";

/**
 * Composio trigger webhook. Does no processing: verify, store, acknowledge.
 * Not yet exercised against a live Composio project.
 */
export async function POST(request: Request) {
  const secret = process.env.COMPOSIO_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Composio webhook is not configured" }, { status: 503 });

  const rawBody = await request.text();
  const id = request.headers.get("webhook-id");
  const ok = verifyComposioWebhook({
    secret, id, rawBody,
    timestamp: request.headers.get("webhook-timestamp"),
    signature: request.headers.get("webhook-signature"),
  });
  if (!ok) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });

  const event = JSON.parse(rawBody);
  if (event.type !== "composio.trigger.message" || event.metadata?.trigger_slug !== "GMAIL_NEW_GMAIL_MESSAGE") {
    return NextResponse.json({ ok: true, ignored: true });
  }
  const messageId = event.data?.message_id ?? event.data?.messageId ?? event.data?.id;
  const db = getDb();
  const account = (await db.query("select id from mail_accounts where provider = 'composio' and external_id = $1", [event.metadata.connected_account_id]))[0];
  if (!account || !messageId) return NextResponse.json({ ok: true, ignored: true });

  await ingestMessageEvent(db, { accountId: account.id, provider: "composio", eventId: id!, messageId: String(messageId), payload: event.metadata });
  return NextResponse.json({ ok: true });
}
