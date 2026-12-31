import { callbackSecretHash, decideFromButton, getDb, linkChat, verifyTelegramSecret } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";

/**
 * Messages and button presses from a bot the user connected. Called by
 * Telegram, not a browser, so there is no session: the secret registered with
 * Telegram is checked before the body is even read. What a press may do is
 * decided in `decideFromButton`. Answers are given in the response itself,
 * which is how Telegram lets a webhook reply, so this route calls nothing.
 */
const id = z.union([z.number().int(), z.string().regex(/^-?\d{1,20}$/)]).transform(String);
const chat = z.object({ id, type: z.string().max(20), username: z.string().max(64).optional(), first_name: z.string().max(200).optional() });
const update = z.object({
  message: z.object({ chat, text: z.string().max(5000).optional() }).optional(),
  callback_query: z.object({ id: z.string().max(100), from: z.object({ id }), data: z.string().max(64).optional(), message: z.object({ chat }).optional() }).optional(),
});
const MAX_BODY = 100_000;

export async function POST(request: Request, { params }: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await params;
  const db = getDb();
  if (!verifyTelegramSecret(request.headers.get("x-telegram-bot-api-secret-token"), await callbackSecretHash(db, channelId))) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return NextResponse.json({ ok: true });
  const body = update.safeParse(await request.json().catch(() => null));
  // Telegram repeats anything not answered with 200, so what is not understood is accepted and ignored.
  if (!body.success) return NextResponse.json({ ok: true });
  const { message, callback_query: press } = body.data;

  if (press) {
    const answer = press.message && press.data
      ? await decideFromButton(db, { channelId, chatId: press.message.chat.id, fromId: press.from.id, data: press.data })
      : { text: "That button is not from this app." };
    return NextResponse.json({ method: "answerCallbackQuery", callback_query_id: press.id, text: answer.text.slice(0, 190), show_alert: true });
  }
  if (message?.text) {
    const outcome = await linkChat(db, channelId, { chatId: message.chat.id, chatType: message.chat.type, chatLabel: message.chat.username ? `@${message.chat.username}` : (message.chat.first_name ?? "Private chat"), text: message.text });
    const reply = {
      linked: "Connected. Notifications from your inbox will arrive here.",
      wrong: "That code is not right, or it has expired. You can get a new one in the app.",
      group: "That code no longer works, because others here have seen it. Get a new one in the app and send it to this bot in a private chat.",
      ignored: null,
    }[outcome];
    if (reply) return NextResponse.json({ method: "sendMessage", chat_id: message.chat.id, text: reply });
  }
  return NextResponse.json({ ok: true });
}
