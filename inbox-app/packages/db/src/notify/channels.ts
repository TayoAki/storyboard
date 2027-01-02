import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { parseBotToken, parsePublicUrl, parseSlackWebhook, type RuleAction } from "@app/core";
import type { Db, Queryable } from "../db";
import { enqueue } from "../queue";
import { getRule, updateRule } from "../rule-admin";
import { requestFlush } from "./outbox";
import { canEncrypt, decryptSecret, encryptSecret, EncryptionKeyMissing, fingerprint, randomSecret } from "./secrets";

/** The user's own Slack and Telegram channels. Nothing here returns a secret or talks to the network: the worker does that. */

export type ChannelKind = "slack" | "telegram" | "push";
/** The kinds a person connects by pasting something. Devices are switched on from the device itself (devices.ts). */
export type PastedKind = Exclude<ChannelKind, "push">;
export type ChannelStatus = "linking" | "active" | "paused" | "removing";
/** What screens and routes may see. */
export type Channel = {
  id: string; kind: ChannelKind; name: string; status: ChannelStatus;
  pausedReason: string | null; pausedBy: "user" | "failures" | null;
  /** The last characters of the address, to tell channels apart. */
  hint: string;
  botName: string | null; chatLabel: string | null; linked: boolean; receivesClicks: boolean;
  codeExpiresAt: Date | null; setupError: string | null;
  hourlyCap: number; failures: number; lastOkAt: Date | null; createdAt: Date;
};

export const NOTIFY_JOBS = { flush: "notify-flush", tick: "notify-tick", telegramSetup: "telegram-setup", telegramCheck: "telegram-link-check", telegramEdit: "telegram-edit", telegramRemove: "telegram-remove" } as const;
export const MAX_CHANNELS = 10;
export const HOURLY_CAP = { min: 1, max: 60, default: 10 } as const;
/** Failed attempts in a row before a channel is paused. */
export const PAUSE_AFTER = 5;
export const LINK_CODE_MINUTES = 15;
const LINK_CODE_TRIES = 10;
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Everything but the secret and the fingerprints. The full row is read only by `channelSecrets`.
const COLUMNS = `id, kind, name, status, paused_reason, paused_by, secret_hint, bot_name, chat_label, chat_id is not null as linked, receives_clicks,
  case when link_secret_hash is not null then link_code_expires_at end as link_code_expires_at, setup_error, hourly_cap, failures, last_ok_at, created_at`;
const toChannel = (row: any): Channel => ({
  id: row.id, kind: row.kind, name: row.name, status: row.status, pausedReason: row.paused_reason, pausedBy: row.paused_by, hint: row.secret_hint,
  botName: row.bot_name, chatLabel: row.chat_label, linked: row.kind !== "telegram" || row.linked, receivesClicks: row.receives_clicks,
  codeExpiresAt: row.link_code_expires_at, setupError: row.setup_error, hourlyCap: row.hourly_cap, failures: row.failures, lastOkAt: row.last_ok_at, createdAt: row.created_at,
});

export async function listChannels(db: Queryable, accountId: string): Promise<Channel[]> {
  return (await db.query(`select ${COLUMNS} from notify_channels where mail_account_id = $1 and status <> 'removing' order by created_at, id`, [accountId])).map(toChannel);
}
export async function getChannel(db: Queryable, accountId: string, id: string): Promise<Channel | null> {
  const [row] = await db.query(`select ${COLUMNS} from notify_channels where mail_account_id = $1 and id = $2 and status <> 'removing'`, [accountId, id]);
  return row ? toChannel(row) : null;
}

export type ChannelResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };
const NAME_PROBLEM = "Give the channel a name of up to 60 characters.";
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();
const goodName = (name: string) => name.length > 0 && name.length <= 60;
/** Where Telegram can reach this app, or null. Buttons and linking by webhook need it. */
export const callbackOrigin = (env: Record<string, string | undefined> = process.env) => {
  const url = parsePublicUrl(env.APP_URL);
  return url?.https ? url.origin : null;
};

function newCode() {
  const code = Array.from({ length: 10 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
  return { code, hash: fingerprint(code), expiresAt: new Date(Date.now() + LINK_CODE_MINUTES * 60_000) };
}

/**
 * Save a channel. The address or token is checked for shape, encrypted, and
 * never returned. A Slack channel is ready at once. A Telegram channel comes
 * back with the one-time code the user must send to the bot; it is shown once
 * and only its fingerprint is stored.
 */
export async function createChannel(db: Db, accountId: string, input: { kind: PastedKind; name: string; secret: string; userId: string }): Promise<ChannelResult<{ id: string; code?: string }>> {
  if (!canEncrypt()) return { ok: false, error: new EncryptionKeyMissing().message };
  const name = cleanName(input.name);
  if (!goodName(name)) return { ok: false, field: "name", error: NAME_PROBLEM };
  const checked = input.kind === "slack" ? parseSlackWebhook(input.secret) : parseBotToken(input.secret);
  if (!checked.ok) return { ok: false, field: "secret", error: checked.error };

  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const existing = await tx.query("select 1 from notify_channels where mail_account_id = $1 and status <> 'removing'", [accountId]);
    if (existing.length >= MAX_CHANNELS) return { ok: false as const, error: `You can have up to ${MAX_CHANNELS} channels. Remove one first.` };
    const id = `ch_${randomUUID()}`;
    const hint = checked.value.slice(-4);
    if (input.kind === "slack") {
      await tx.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint) values ($1,$2,'slack',$3,'active',$4,$5)", [id, accountId, name, encryptSecret(JSON.stringify({ webhookUrl: checked.value }), id), hint]);
      return { ok: true as const, id };
    }
    const callbackSecret = randomSecret();
    const { code, hash, expiresAt } = newCode();
    await tx.query(
      `insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint, callback_secret_hash, link_secret_hash, link_code_expires_at, link_code_user_id)
       values ($1,$2,'telegram',$3,'linking',$4,$5,$6,$7,$8,$9)`,
      [id, accountId, name, encryptSecret(JSON.stringify({ botToken: checked.value, callbackSecret }), id), hint, fingerprint(callbackSecret), hash, expiresAt, input.userId],
    );
    await enqueue(tx, { type: NOTIFY_JOBS.telegramSetup, key: `${NOTIFY_JOBS.telegramSetup}:${id}`, payload: { accountId, channelId: id } });
    return { ok: true as const, id, code };
  });
}

/** A fresh one-time code. The earlier one stops working. Also used to link another chat; the present one stays linked until then. */
export async function renewLinkCode(db: Db, accountId: string, id: string, userId: string): Promise<ChannelResult<{ code: string }>> {
  const { code, hash, expiresAt } = newCode();
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `update notify_channels set link_secret_hash = $3, link_code_expires_at = $4, link_code_user_id = $5, link_code_tries = 0, setup_error = null, updated_at = now()
       where id = $1 and mail_account_id = $2 and kind = 'telegram' and status <> 'removing' returning bot_name`,
      [id, accountId, hash, expiresAt, userId],
    );
    if (rows.length === 0) return { ok: false as const, error: "That channel was not found." };
    // Setting up again also repairs a bot whose first check failed.
    await enqueue(tx, { type: NOTIFY_JOBS.telegramSetup, key: `${NOTIFY_JOBS.telegramSetup}:${id}:${randomUUID()}`, payload: { accountId, channelId: id } });
    return { ok: true as const, code };
  });
}

/** For servers Telegram cannot reach: ask the worker to look for the code in the bot's messages. */
export async function requestLinkCheck(db: Queryable, accountId: string, id: string): Promise<boolean> {
  if (!(await getChannel(db, accountId, id))) return false;
  return enqueue(db, { type: NOTIFY_JOBS.telegramCheck, key: `${NOTIFY_JOBS.telegramCheck}:${id}:${randomUUID()}`, payload: { accountId, channelId: id }, maxAttempts: 1 });
}

export type LinkAttempt = { chatId: string; chatType: string; chatLabel: string; text: string };
/**
 * Link a chat that sent the one-time code. Private chats only: in a group,
 * anyone there could press Approve. The code works once, and is dropped after
 * ten wrong guesses.
 */
export async function linkChat(db: Queryable, channelId: string, attempt: LinkAttempt): Promise<"linked" | "wrong" | "group" | "ignored"> {
  const code = attempt.text.trim().replace(/^\/start(@\w+)?\s+/i, "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6,20}$/.test(code)) return "ignored";
  const [open] = await db.query("select link_secret_hash = $2 as hit from notify_channels where id = $1 and status <> 'removing' and link_secret_hash is not null and link_code_expires_at > now()", [channelId, fingerprint(code)]);
  if (!open) return "ignored";
  if (!open.hit) {
    await db.query(
      `update notify_channels set link_code_tries = link_code_tries + 1, link_secret_hash = case when link_code_tries + 1 >= $2 then null else link_secret_hash end where id = $1`,
      [channelId, LINK_CODE_TRIES],
    );
    return "wrong";
  }
  if (attempt.chatType !== "private") {
    // Everyone in the group has now seen the code, so it is spent.
    await db.query("update notify_channels set link_secret_hash = null where id = $1", [channelId]);
    return "group";
  }
  const rows = await db.query(
    `update notify_channels set chat_id = $3, chat_label = $4, linked_user_id = link_code_user_id, link_secret_hash = null, link_code_expires_at = null, link_code_tries = 0, setup_error = null, talk_chat = null, talk_at = null,
       status = case when status = 'linking' then 'active' else status end, updated_at = now()
     where id = $1 and link_secret_hash = $2 and link_code_expires_at > now() returning id`,
    [channelId, fingerprint(code), attempt.chatId, attempt.chatLabel.slice(0, 80)],
  );
  return rows.length > 0 ? "linked" : "ignored";
}

export type ChannelPatch = { name?: string; hourlyCap?: number; paused?: boolean; /** Slack only: a new webhook address. */ secret?: string };
export async function updateChannel(db: Db, accountId: string, id: string, patch: ChannelPatch): Promise<ChannelResult> {
  const channel = await getChannel(db, accountId, id);
  if (!channel) return { ok: false, error: "That channel was not found." };
  const name = patch.name === undefined ? channel.name : cleanName(patch.name);
  if (!goodName(name)) return { ok: false, field: "name", error: NAME_PROBLEM };
  const cap = patch.hourlyCap ?? channel.hourlyCap;
  if (!Number.isInteger(cap) || cap < HOURLY_CAP.min || cap > HOURLY_CAP.max) return { ok: false, field: "hourlyCap", error: `Choose a whole number from ${HOURLY_CAP.min} to ${HOURLY_CAP.max}.` };
  let secret: { enc: string; hint: string } | null = null;
  if (patch.secret !== undefined) {
    if (channel.kind !== "slack") return { ok: false, field: "secret", error: "To use another bot, add it as a new channel." };
    if (!canEncrypt()) return { ok: false, field: "secret", error: new EncryptionKeyMissing().message };
    const checked = parseSlackWebhook(patch.secret);
    if (!checked.ok) return { ok: false, field: "secret", error: checked.error };
    secret = { enc: encryptSecret(JSON.stringify({ webhookUrl: checked.value }), id), hint: checked.value.slice(-4) };
  }
  if (patch.paused === false && channel.status === "paused" && !channel.linked) return { ok: false, error: "Link a chat first." };
  // Something the channel was waiting on may have changed, so look at what is waiting again.
  await db.tx(async (tx) => {
    await tx.query(
      `update notify_channels set name = $3, hourly_cap = $4, secret_enc = coalesce($5, secret_enc), secret_hint = coalesce($6, secret_hint),
         status = case when $7::boolean and status = 'active' then 'paused' when not $7::boolean and status = 'paused' then 'active' else status end,
         paused_by = case when $7::boolean and status = 'active' then 'user' when not $7::boolean then null else paused_by end,
         paused_reason = case when $7::boolean and status = 'active' then 'You paused it.' when not $7::boolean then null else paused_reason end,
         failures = case when not $7::boolean then 0 else failures end, updated_at = now()
       where id = $1 and mail_account_id = $2`,
      [id, accountId, name, cap, secret?.enc ?? null, secret?.hint ?? null, patch.paused ?? null],
    );
    if (patch.paused === false) {
      // What waited longer than a day is no longer news.
      await tx.query("update notifications set status = 'cancelled', hold_reason = 'The channel was paused for more than a day', finished_at = now() where channel_id = $1 and status = 'queued' and created_at < now() - interval '24 hours'", [id]);
    }
    await requestFlush(tx, accountId, id);
  });
  return { ok: true };
}

export type RuleUse = { id: string; name: string; enabled: boolean; kind: string; uses: boolean };
/** Every rule, and whether it notifies this channel. */
export async function rulesForChannel(db: Queryable, accountId: string, id: string): Promise<RuleUse[]> {
  return db.query<RuleUse>(
    `select id, name, enabled, kind, exists (select 1 from jsonb_array_elements(actions) a where a->>'type' = 'notify' and a->'params'->>'channelId' = $2) as uses
     from rules where mail_account_id = $1 order by position, created_at`,
    [accountId, id],
  );
}

/** Add "notify this channel" to a rule, or take it out. Everything else about the rule stays as it is. */
export async function setRuleChannel(db: Db, accountId: string, channelId: string, ruleId: string, on: boolean): Promise<ChannelResult> {
  if (!(await getChannel(db, accountId, channelId))) return { ok: false, error: "That channel was not found." };
  return db.tx(async (tx) => {
    await tx.query("select 1 from rules where id = $1 and mail_account_id = $2 for update", [ruleId, accountId]);
    const rule = await getRule(tx, accountId, ruleId);
    if (!rule) return { ok: false as const, error: "That rule no longer exists." };
    const isThis = (action: RuleAction) => action.type === "notify" && action.params?.channelId === channelId;
    const without = rule.actions.filter((action) => !isThis(action));
    if (on && rule.actions.some(isThis)) return { ok: true as const };
    // The rule screen allows each kind of action once, so a second channel would make the rule impossible to save there.
    if (on && without.some((action) => action.type === "notify")) return { ok: false as const, error: `“${rule.name}” already notifies another channel. Take that one out first.` };
    if (on && without.length >= 10) return { ok: false as const, error: `“${rule.name}” already has 10 actions, which is the most a rule can have.` };
    if (!on && without.length === 0 && rule.kind === "standard") return { ok: false as const, error: `Notifying you is all “${rule.name}” does. Give it something else to do first, or delete the rule.` };
    await updateRule(tx, accountId, ruleId, { ...rule, actions: on ? [...without, { type: "notify", params: { channelId } }] : without });
    return { ok: true as const };
  });
}

/** Remove a channel with its log and its secret. Refused while a rule still uses it, so no rule starts failing. */
export async function removeChannel(db: Db, accountId: string, id: string): Promise<ChannelResult> {
  const channel = await getChannel(db, accountId, id);
  if (!channel) return { ok: false, error: "That channel was not found." };
  const using = (await rulesForChannel(db, accountId, id)).filter((rule) => rule.uses).map((rule) => `“${rule.name}”`);
  if (using.length > 0) return { ok: false, error: `Still used by ${using.join(", ")}. Take the channel out of ${using.length === 1 ? "that rule" : "those rules"} first.` };
  if (channel.kind !== "telegram") {
    await db.query("delete from notify_channels where id = $1 and mail_account_id = $2", [id, accountId]);
    return { ok: true };
  }
  await db.tx(async (tx) => {
    await tx.query("update notify_channels set status = 'removing', link_secret_hash = null, updated_at = now() where id = $1", [id]);
    await enqueue(tx, { type: NOTIFY_JOBS.telegramRemove, key: `${NOTIFY_JOBS.telegramRemove}:${id}`, payload: { accountId, channelId: id }, maxAttempts: 3 });
  });
  return { ok: true };
}

export type ChannelRow = {
  id: string; mail_account_id: string; kind: ChannelKind; name: string; status: ChannelStatus; chat_id: string | null; receives_clicks: boolean;
  hourly_cap: number; failures: number; secret_enc: string; callback_secret_hash: string | null;
};
/** For the worker and the assistant in Telegram: the full row, with the encrypted secret. */
export async function channelRow(db: Queryable, id: string): Promise<ChannelRow | null> {
  return (await db.query<ChannelRow>("select * from notify_channels where id = $1", [id]))[0] ?? null;
}
/** For the same two: the decrypted secret. Throws EncryptionKeyMissing or SecretUnreadable. */
export const channelSecrets = (row: Pick<ChannelRow, "id" | "secret_enc">): { webhookUrl: string; botToken: string; callbackSecret: string } => JSON.parse(decryptSecret(row.secret_enc, row.id));

/** Kept here so tests can make a valid key without knowing its format. */
export const newEncryptionKey = () => randomBytes(32).toString("base64");

/** For the webhook route only: the fingerprint of the secret Telegram must present for this channel. */
export async function callbackSecretHash(db: Queryable, channelId: string): Promise<string | null> {
  const [row] = await db.query("select callback_secret_hash from notify_channels where id = $1 and kind = 'telegram' and status <> 'removing'", [channelId]);
  return row?.callback_secret_hash ?? null;
}
