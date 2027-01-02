import { callTelegram, currentTalk, endTalk, mailboxHas, readTelegramFile, telegramPerson, withActor, type Db, type TelegramPerson } from "@app/db";
import { escapeTelegram } from "@app/core";
import { accessProblem } from "@/lib/auth/access";
import { settle, think } from "@/lib/outside/talk";
import { listen } from "@/lib/voice/listen";
import { HEAR_LIMITS, SOUND_TYPES } from "@/lib/voice/model";
import { answerMessages, cardMessage, html, settledMessage, type Message } from "./words";

/**
 * The assistant in Telegram: written or spoken to in the private chat that is
 * linked to a channel, through the person's own bot. It is the same assistant
 * with the same tools, limits and cards as in the app and in Slack.
 */
export type TelegramMessage = { chat: { id: string; type: string }; text?: string; voice?: { file_id: string; duration: number; mime_type?: string } };
export const TELEGRAM_HELP = "Ask me about your mail, in writing or with a voice message. For example:\n• What needs an answer today?\n• Archive the newsletters\n• Tell Ana that Friday works\n\nWhen something should change, I show you a button first. Send /new to start a new conversation.";

/** Telegram takes the formatting or refuses the whole message. Refused, the same words go out without it. */
async function send(token: string, chatId: string, message: Message): Promise<void> {
  const sent = await callTelegram(token, "sendMessage", { chat_id: chatId, ...message });
  if (sent.outcome === "refused" && !sent.temporary && !message.reply_markup) await callTelegram(token, "sendMessage", { chat_id: chatId, text: message.text.replace(/<\/?[a-z]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), link_preview_options: { is_disabled: true } });
}

/** "typing…" until the work is done. Telegram shows it for five seconds at a time. */
async function typing<T>(token: string, chatId: string, work: () => Promise<T>): Promise<T> {
  const tell = () => void callTelegram(token, "sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
  tell();
  const again = setInterval(tell, 4500);
  try {
    return await work();
  } finally {
    clearInterval(again);
  }
}

async function spoken(db: Db, who: TelegramPerson, voice: NonNullable<TelegramMessage["voice"]>): Promise<{ text: string } | { error: string }> {
  if (!(await mailboxHas(db, who.account.id, "voice"))) return { error: "Your plan does not include talking to the app. Write to me instead." };
  const format = SOUND_TYPES[(voice.mime_type ?? "audio/ogg").split(";")[0]!.trim().toLowerCase()];
  if (!format) return { error: "I cannot listen to this kind of recording. Write to me instead." };
  if (voice.duration > HEAR_LIMITS.seconds) return { error: "That was too long. Talk for up to two minutes at a time." };
  const sound = await readTelegramFile(who.token, voice.file_id, HEAR_LIMITS.bytes);
  if (!sound) return { error: "I could not get that recording from Telegram. Send it again, or write to me." };
  const answer = (await (await listen(db, { account: who.account, user: { id: who.actor.userId } }, { sound, format, seconds: Math.max(1, voice.duration), signal: AbortSignal.timeout(30_000) })).json()) as { text?: string; error?: string };
  return answer.text ? { text: answer.text } : { error: answer.error ?? "I did not hear any words. Try again." };
}

export async function hearTelegram(db: Db, origin: string, channelId: string, message: TelegramMessage): Promise<void> {
  // A group could only ask for one person's mailbox, in front of everybody.
  const who = message.chat.type === "private" ? await telegramPerson(db, channelId, message.chat.id) : null;
  if (!who) return;
  const chat = message.chat.id;
  const say = (text: string) => send(who.token, chat, html(escapeTelegram(text)));
  const problem = !(await mailboxHas(db, who.account.id, "chat")) ? "Your plan does not include Telegram. Whoever looks after the plan can change it in the app." : accessProblem(who.actor, "act");
  if (problem) return say(problem);
  const written = (message.text ?? "").trim();
  const command = /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i.exec(written)?.[1]?.toLowerCase();
  if (command === "new") {
    await endTalk(db, channelId);
    return say("A new conversation. What can I do?");
  }
  if (command || (!written && !message.voice)) return say(TELEGRAM_HELP);

  const answer = await typing(who.token, chat, async () => {
    const heard = written ? { text: written } : await spoken(db, who, message.voice!);
    if ("error" in heard) return heard;
    // What was understood is shown, so that a wrong word is seen before anything comes of it.
    if (!written) await send(who.token, chat, html(`<i>${escapeTelegram(heard.text)}</i>`));
    return withActor(who.actor, async () => think(db, who, { chatId: await currentTalk(db, channelId), text: heard.text, place: "telegram" }));
  });
  if ("error" in answer) return say(answer.error);
  for (const part of answerMessages(answer.text)) await send(who.token, chat, part);
  for (const card of answer.cards) await send(who.token, chat, cardMessage(card.card, card.id, `${origin}/assistant?chat=${answer.chatId}`));
}

/** A button under a card. In a private chat the chat's id is the person's id. */
export async function pressInTelegram(db: Db, origin: string, press: { channelId: string; chatId: string; fromId: string; messageId: number; cardId: string; yes: boolean }): Promise<void> {
  const who = press.fromId === press.chatId ? await telegramPerson(db, press.channelId, press.chatId) : null;
  if (!who) return;
  const say = (text: string) => send(who.token, press.chatId, html(escapeTelegram(text)));
  if (!(await mailboxHas(db, who.account.id, "chat"))) return say("This no longer works here. Open the app.");
  const result = await settle(db, who, { cardId: press.cardId, yes: press.yes, place: "telegram" });
  if (result.state === "used") return say("That button was used already, or it is more than a day old. Ask me again.");
  if (result.state === "refused") return say(result.error);
  const message = settledMessage(result.card, result.text, result.link && { url: origin + result.link.path, text: result.link.text });
  const changed = await callTelegram(who.token, "editMessageText", { chat_id: press.chatId, message_id: press.messageId, ...message });
  if (changed.outcome === "refused") await send(who.token, press.chatId, message);
}
