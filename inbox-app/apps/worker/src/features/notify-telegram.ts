import { telegramMessage } from "@app/core";
import { callbackOrigin, callTelegram, channelRow, channelSecrets, linkChat, NOTIFY_JOBS, reviewCard, type Db, type Job, type NotifyResult } from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";
import { linkFor, toItem } from "./notify";

/** Connecting a Telegram bot, tidying a message after its buttons were used, and disconnecting. */

const problem = (db: Db, id: string, text: string) => db.query("update notify_channels set setup_error = $2, updated_at = now() where id = $1", [id, text]);
const final = (job: Job) => job.attempts >= job.max_attempts;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Check the bot token and, when Telegram can reach this server, register the address for messages and button presses. */
async function setup(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const channel = await channelRow(db, job.payload.channelId);
  if (!channel || channel.kind !== "telegram" || channel.status === "removing") return;
  try {
    const { botToken, callbackSecret } = channelSecrets(channel);
    const me = await callTelegram(botToken, "getMe");
    if (me.outcome === "refused" && !me.temporary) return void (await problem(db, channel.id, `Telegram does not accept this bot token. ${me.error}`));
    if (me.outcome !== "ok") throw new Error(me.error);
    await db.query("update notify_channels set bot_name = $2 where id = $1", [channel.id, String(me.data?.username ?? "").slice(0, 64) || null]);
    const origin = callbackOrigin();
    const hook = origin
      ? await callTelegram(botToken, "setWebhook", { url: `${origin}/api/telegram/${channel.id}`, secret_token: callbackSecret, allowed_updates: ["message", "callback_query"], max_connections: 5 })
      : await callTelegram(botToken, "deleteWebhook");
    if (hook.outcome !== "ok") throw new Error(hook.error);
    // The menu beside the box. Nothing depends on it.
    if (origin) await callTelegram(botToken, "setMyCommands", { commands: [{ command: "new", description: "Start a new conversation" }, { command: "help", description: "What you can ask" }] });
    await db.query("update notify_channels set receives_clicks = $2, setup_error = null, updated_at = now() where id = $1", [channel.id, origin !== null]);
  } catch (error) {
    if (!final(job)) throw error;
    await problem(db, channel.id, text(error));
  }
}

/** Without a public address: read the bot's recent messages once and look for the code. */
async function check(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const channel = await channelRow(db, job.payload.channelId);
  if (!channel || channel.kind !== "telegram" || channel.receives_clicks || channel.status === "removing") return;
  try {
    const updates = await callTelegram(channelSecrets(channel).botToken, "getUpdates", { limit: 100, timeout: 0, allowed_updates: ["message"] });
    if (updates.outcome !== "ok") return void (await problem(db, channel.id, updates.error));
    let answer = "The code has not arrived yet. Send it to the bot, then try again.";
    for (const update of Array.isArray(updates.data) ? updates.data : []) {
      const { chat, text: said } = update?.message ?? {};
      if (!chat || typeof said !== "string") continue;
      const outcome = await linkChat(db, channel.id, { chatId: String(chat.id), chatType: String(chat.type), chatLabel: String(chat.username ? `@${chat.username}` : (chat.first_name ?? "Private chat")), text: said });
      if (outcome === "linked") return;
      if (outcome === "group") answer = "The code was sent in a group, where others can see it. Get a new one and send it in a private chat with the bot.";
    }
    await problem(db, channel.id, answer);
  } catch (error) {
    await problem(db, channel.id, text(error));
  }
}

/** After a decision: take the buttons off the message and say what was decided. */
async function edit(engine: Engine, job: Job): Promise<void> {
  const { db } = engine;
  const [row] = await db.query("select n.*, m.external_id from notifications n join notify_messages m on m.id = n.message_id where n.id = $1", [job.payload.notificationId]);
  const channel = row ? await channelRow(db, row.channel_id) : null;
  if (!row?.external_id || !channel?.chat_id || channel.status === "removing") return;
  const card = await reviewCard(db, row.action_id);
  const message = telegramMessage({ items: [toItem(row.content)], outgoing: card?.outgoing, note: String(job.payload.text), link: linkFor([row]) });
  const result = await callTelegram(channelSecrets(channel).botToken, "editMessageText", { chat_id: channel.chat_id, message_id: Number(row.external_id), ...message });
  // Only the look of an old message is at stake, so it is not worth a dead job.
  if (result.outcome !== "ok" && !(result.outcome === "refused" && !result.temporary) && !final(job)) throw new Error(result.error);
}

/** Tell Telegram to stop calling, then forget the channel. It is forgotten even when Telegram cannot be reached. */
async function remove(engine: Engine, job: Job): Promise<void> {
  const channel = await channelRow(engine.db, job.payload.channelId);
  if (!channel || channel.status !== "removing") return;
  let result: NotifyResult = { outcome: "ok", data: null };
  try {
    result = await callTelegram(channelSecrets(channel).botToken, "deleteWebhook");
  } catch {
    // The token cannot be read any more, so there is nothing to tell Telegram with.
  }
  if (result.outcome !== "ok" && !final(job)) throw new Error(result.error);
  await engine.db.query("delete from notify_channels where id = $1", [channel.id]);
}

registerHandler(NOTIFY_JOBS.telegramSetup, setup);
registerHandler(NOTIFY_JOBS.telegramCheck, check);
registerHandler(NOTIFY_JOBS.telegramEdit, edit);
registerHandler(NOTIFY_JOBS.telegramRemove, remove);
