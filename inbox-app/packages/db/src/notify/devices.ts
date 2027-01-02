import { randomUUID } from "node:crypto";
import { parsePushSubscription, type PushSubscriptionInfo } from "@app/core";
import type { Db, Queryable } from "../db";
import { MAX_CHANNELS, type ChannelResult } from "./channels";
import { canEncrypt, decryptSecret, encryptSecret, EncryptionKeyMissing, fingerprint } from "./secrets";
import { getNotifySettings, saveNotifySettings } from "./settings";

/** A person's phones and computers that show notifications. Together they are one channel, so what goes there is chosen once. */
export type PushDevice = { id: string; label: string; current: boolean; lastOkAt: Date | null; createdAt: Date };
export const MAX_DEVICES = 10;
const LIVE = "exists (select 1 from sessions s where s.id = d.session_id and s.expires_at > now())";

export async function deviceChannel(db: Queryable, accountId: string, userId: string): Promise<{ id: string; status: string } | null> {
  return (await db.query<{ id: string; status: string }>("select id, status from notify_channels where mail_account_id = $1 and kind = 'push' and linked_user_id = $2", [accountId, userId]))[0] ?? null;
}
export async function listDevices(db: Queryable, channelId: string, sessionId?: string): Promise<PushDevice[]> {
  const rows = await db.query(`select d.id, d.label, d.session_id, d.last_ok_at, d.created_at from push_devices d where d.channel_id = $1 and ${LIVE} order by d.created_at, d.id`, [channelId]);
  return rows.map((row) => ({ id: row.id, label: row.label, current: row.session_id === sessionId, lastOkAt: row.last_ok_at, createdAt: row.created_at }));
}

/**
 * Show this mailbox's notifications on the device that asks. `approvals`: when
 * nothing is told anywhere yet what waits for approval, tell it here.
 */
export async function addDevice(db: Db, input: { accountId: string; userId: string; sessionId: string; label: string; subscription: unknown; approvals: boolean }): Promise<ChannelResult<{ channelId: string }>> {
  if (!canEncrypt()) return { ok: false, error: new EncryptionKeyMissing().message };
  const checked = parsePushSubscription(input.subscription);
  if (!checked.ok) return { ok: false, error: checked.error };
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [input.accountId]);
    let channel = await deviceChannel(tx, input.accountId, input.userId);
    if (!channel) {
      const others = await tx.query("select 1 from notify_channels where mail_account_id = $1 and status <> 'removing'", [input.accountId]);
      if (others.length >= MAX_CHANNELS) return { ok: false as const, error: `You can have up to ${MAX_CHANNELS} channels. Remove one first.` };
      const [person] = await tx.query<{ name: string }>("select coalesce(nullif(trim(name), ''), email) as name from users where id = $1", [input.userId]);
      channel = { id: `ch_${randomUUID()}`, status: "active" };
      await tx.query("insert into notify_channels (id, mail_account_id, kind, name, status, secret_enc, secret_hint, linked_user_id) values ($1,$2,'push',$3,'active','','',$4)", [channel.id, input.accountId, `Devices of ${person?.name ?? "you"}`.slice(0, 60), input.userId]);
    } else if (channel.status === "paused") {
      await tx.query("update notify_channels set status = 'active', paused_by = null, paused_reason = null, failures = 0, updated_at = now() where id = $1", [channel.id]);
    }
    const hash = fingerprint(checked.value.endpoint);
    const count = await tx.query("select 1 from push_devices where channel_id = $1 and endpoint_hash <> $2", [channel.id, hash]);
    if (count.length >= MAX_DEVICES) return { ok: false as const, error: `You can have up to ${MAX_DEVICES} devices. Turn one off first.` };
    // The same browser, now used by somebody else: it must not go on telling the next person what the last one gets.
    await tx.query("delete from push_devices where endpoint_hash = $1 and user_id <> $2", [hash, input.userId]);
    const id = `pd_${randomUUID()}`;
    await tx.query("delete from push_devices where channel_id = $1 and endpoint_hash = $2", [channel.id, hash]);
    await tx.query("insert into push_devices (id, channel_id, mail_account_id, user_id, session_id, endpoint_hash, secret_enc, label) values ($1,$2,$3,$4,$5,$6,$7,$8)", [id, channel.id, input.accountId, input.userId, input.sessionId, hash, encryptSecret(JSON.stringify(checked.value), id), input.label.slice(0, 80)]);
    if (input.approvals) {
      const settings = await getNotifySettings(tx, input.accountId);
      if (!settings.reviewChannelId) await saveNotifySettings(tx, input.accountId, { ...settings, reviewChannelId: channel.id });
    }
    return { ok: true as const, channelId: channel.id };
  });
}

/** Whether the browser with this address is switched on for the mailbox. */
export async function deviceIsOn(db: Queryable, accountId: string, userId: string, endpoint: string): Promise<boolean> {
  return (await db.query(`select 1 from push_devices d where d.mail_account_id = $1 and d.user_id = $2 and d.endpoint_hash = $3 and ${LIVE}`, [accountId, userId, fingerprint(endpoint)])).length > 0;
}
/** Turn one device off, by its id or by the address its browser knows. Only one's own. */
export async function removeDevice(db: Queryable, accountId: string, userId: string, which: { id?: string; endpoint?: string }): Promise<boolean> {
  return (await db.query("delete from push_devices where mail_account_id = $1 and user_id = $2 and (id = $3 or endpoint_hash = $4) returning id", [accountId, userId, which.id ?? null, which.endpoint ? fingerprint(which.endpoint) : null])).length > 0;
}

/** Worker only: the devices to send to, with their addresses. One that cannot be read any more is left out. */
export async function pushTargets(db: Queryable, channelId: string): Promise<{ id: string; device: PushSubscriptionInfo }[]> {
  const rows = await db.query<{ id: string; secret_enc: string }>(`select d.id, d.secret_enc from push_devices d where d.channel_id = $1 and ${LIVE} order by d.created_at`, [channelId]);
  return rows.flatMap((row) => {
    try {
      return [{ id: row.id, device: JSON.parse(decryptSecret(row.secret_enc, row.id)) as PushSubscriptionInfo }];
    } catch {
      return [];
    }
  });
}
export async function dropDevice(db: Queryable, id: string): Promise<void> {
  await db.query("delete from push_devices where id = $1", [id]);
}
export async function deviceReached(db: Queryable, id: string): Promise<void> {
  await db.query("update push_devices set last_ok_at = now() where id = $1", [id]);
}
