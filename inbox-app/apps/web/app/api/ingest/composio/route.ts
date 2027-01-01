import { getDb, ingestMessageEvent, noteArrival } from "@app/db";
import { mailService } from "@app/core";
import { verifyComposioWebhook } from "@app/mail";
import { NextResponse } from "next/server";
import { NEW_MAIL_TRIGGERS } from "@/lib/connect/composio";
import { noticeSecret } from "@/lib/connect/notices";

/**
 * Composio trigger webhook. Does no processing: verify, store, acknowledge.
 * Not yet exercised against a live Composio project.
 */
export async function POST(request: Request) {
  const secret = await noticeSecret();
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
  const slug = event.metadata?.trigger_slug;
  if (event.type !== "composio.trigger.message" || !Object.values<unknown>(NEW_MAIL_TRIGGERS).includes(slug)) {
    return NextResponse.json({ ok: true, ignored: true });
  }
  const messageId = event.data?.message_id ?? event.data?.messageId ?? event.data?.id;
  const db = getDb();
  const account = (await db.query<{ id: string; provider: string }>("select id, provider from mail_accounts where external_id = $1", [event.metadata.connected_account_id]))[0];
  const service = account && mailService(account.provider);
  if (!account || !service || !messageId || NEW_MAIL_TRIGGERS[service.toolkit] !== slug) return NextResponse.json({ ok: true, ignored: true });

  const notice = { accountId: account.id, provider: account.provider, eventId: id!, messageId: String(messageId), payload: event.metadata };
  if (service.toolkit === "outlook") await noteArrival(db, notice);
  else await ingestMessageEvent(db, notice);
  return NextResponse.json({ ok: true });
}
