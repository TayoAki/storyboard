import { randomBytes, randomUUID } from "node:crypto";
import { WEBHOOK_EVENT_NAMES, WEBHOOK_TEST, type WebhookEvent } from "@app/core";
import type { Db, Queryable } from "../db";
import { canEncrypt, decryptSecret, encryptSecret, EncryptionKeyMissing } from "../notify/secrets";
import { checkAddress } from "../outbound";
import { planLimitProblem } from "../billing/limits";
import { enqueue } from "../queue";
import type { ToolResult } from "../tools/connections";

/** The user's own webhooks. Events are noted by triggers (381_webhooks.sql); sending is apps/worker/src/features/webhooks.ts. */

export type Webhook = {
  id: string; name: string; url: string; host: string; events: WebhookEvent[]; status: "active" | "paused"; pausedBy: "user" | "failures" | null; pausedReason: string | null;
  secretHint: string; oldSecretUntil: Date | null; failures: number; lastOkAt: Date | null; sample: boolean; createdAt: Date;
  delivered: number; failed: number; waiting: number;
};
export type DeliveryStatus = "queued" | "sending" | "delivered" | "failed" | "cancelled";
export const DELIVERY_STATUSES: readonly DeliveryStatus[] = ["queued", "sending", "delivered", "failed", "cancelled"];
export type Delivery = { id: string; webhookId: string; event: string; payload: unknown; status: DeliveryStatus; attempts: number; nextTryAt: Date | null; createdAt: Date; finishedAt: Date | null; lastError: string | null; lastStatus: number | null };
export type Attempt = { id: string; number: number; httpStatus: number | null; error: string | null; answer: string | null; durationMs: number; createdAt: Date };

export const DELIVER_JOB = "webhook-deliver";
export const MAX_WEBHOOKS = 10;
/** After a change of key, the earlier one signs as well for this long. */
export const OLD_SECRET_HOURS = 24;
/** What waited longer than this while a webhook was paused is dropped when it is resumed. */
export const RESUME_HOURS = 24;
const NOT_FOUND = "That webhook was not found.";

const WEBHOOKS = `select w.*, (select count(*)::int from webhook_deliveries d where d.webhook_id = w.id and d.status = 'delivered' and d.created_at > now() - interval '7 days') as delivered,
  (select count(*)::int from webhook_deliveries d where d.webhook_id = w.id and d.status = 'failed' and d.created_at > now() - interval '7 days') as failed,
  (select count(*)::int from webhook_deliveries d where d.webhook_id = w.id and d.status in ('queued', 'sending')) as waiting from webhooks w`;
const toWebhook = (row: any): Webhook => ({
  id: row.id, name: row.name, url: row.url, host: new URL(row.url).host, events: row.events, status: row.status, pausedBy: row.paused_by, pausedReason: row.paused_reason, secretHint: row.secret_hint,
  oldSecretUntil: row.old_secret_enc && row.old_secret_until > new Date() ? row.old_secret_until : null, failures: row.failures, lastOkAt: row.last_ok_at, sample: row.sample, createdAt: row.created_at,
  delivered: row.delivered, failed: row.failed, waiting: row.waiting,
});

export async function listWebhooks(db: Queryable, accountId: string): Promise<Webhook[]> {
  return (await db.query(`${WEBHOOKS} where w.mail_account_id = $1 order by w.created_at, w.id`, [accountId])).map(toWebhook);
}
export async function getWebhook(db: Queryable, accountId: string, id: string): Promise<Webhook | null> {
  const [row] = await db.query(`${WEBHOOKS} where w.mail_account_id = $1 and w.id = $2`, [accountId, id]);
  return row ? toWebhook(row) : null;
}

/** A signing key in the form the Standard Webhooks specification gives it: "whsec_" and base64 of the bytes that sign. */
const newSecret = () => `whsec_${randomBytes(32).toString("base64")}`;
const cleanEvents = (events: readonly string[]) => WEBHOOK_EVENT_NAMES.filter((name) => events.includes(name));
const readName = (name: string) => name.replace(/\s+/g, " ").trim();

export type WebhookInput = { name: string; url: string; events: string[] };
function check(input: WebhookInput): { ok: true; name: string; url: string; events: WebhookEvent[] } | { ok: false; field: string; error: string } {
  const name = readName(input.name);
  if (!name || name.length > 60) return { ok: false, field: "name", error: "Give it a name of up to 60 characters." };
  const address = checkAddress(input.url);
  if (!address.ok) return { ok: false, field: "url", error: address.error };
  const events = cleanEvents(input.events);
  if (events.length === 0 || events.length !== new Set(input.events).size) return { ok: false, field: "events", error: "Choose at least one event from the list." };
  return { ok: true, name, url: address.url, events };
}

/** Save a webhook. The signing key is in the answer once and is stored encrypted. */
export async function createWebhook(db: Db, accountId: string, input: WebhookInput): Promise<ToolResult<{ id: string; secret: string }>> {
  if (!canEncrypt()) return { ok: false, error: new EncryptionKeyMissing().message };
  const checked = check(input);
  if (!checked.ok) return checked;
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const [held] = await tx.query<{ n: number }>("select count(*)::int as n from webhooks where mail_account_id = $1", [accountId]);
    if ((held?.n ?? 0) >= MAX_WEBHOOKS) return { ok: false as const, error: `You can have up to ${MAX_WEBHOOKS} webhooks. Remove one first.` };
    const full = await planLimitProblem(tx, accountId, "webhooks");
    if (full) return { ok: false as const, error: full };
    const id = `wh_${randomUUID()}`;
    const secret = newSecret();
    await tx.query("insert into webhooks (id, mail_account_id, name, url, events, secret_enc, secret_hint) values ($1,$2,$3,$4,$5,$6,$7)", [id, accountId, checked.name, checked.url, checked.events, encryptSecret(secret, id), secret.slice(-5)]);
    return { ok: true as const, id, secret };
  });
}

export async function updateWebhook(db: Db, accountId: string, id: string, patch: Partial<WebhookInput> & { paused?: boolean }): Promise<ToolResult> {
  const now = await getWebhook(db, accountId, id);
  if (!now) return { ok: false, error: NOT_FOUND };
  const checked = check({ name: patch.name ?? now.name, url: patch.url ?? now.url, events: patch.events ?? now.events });
  // Pausing must work even when the saved address would no longer be accepted.
  if (!checked.ok && (patch.name ?? patch.url ?? patch.events) !== undefined) return checked;
  await db.tx(async (tx) => {
    if (checked.ok) await tx.query("update webhooks set name = $3, url = $4, events = $5, updated_at = now() where id = $1 and mail_account_id = $2", [id, accountId, checked.name, checked.url, checked.events]);
    if (patch.paused === true) await tx.query("update webhooks set status = 'paused', paused_by = 'user', paused_reason = 'You paused it.', updated_at = now() where id = $1 and mail_account_id = $2 and status = 'active'", [id, accountId]);
    if (patch.paused === false && now.status === "paused" && !now.sample) await resume(tx, accountId, id);
  });
  return { ok: true };
}

async function resume(tx: Queryable, accountId: string, id: string): Promise<void> {
  await tx.query("update webhooks set status = 'active', paused_by = null, paused_reason = null, failures = 0, updated_at = now() where id = $1", [id]);
  await tx.query(`update webhook_deliveries set status = 'cancelled', finished_at = now(), next_try_at = null where webhook_id = $1 and status = 'queued' and created_at < now() - interval '${RESUME_HOURS} hours'`, [id]);
  for (const row of await tx.query<{ id: string }>("select id from webhook_deliveries where webhook_id = $1 and status = 'queued' order by created_at", [id])) await queueDelivery(tx, accountId, row.id);
}
export const queueDelivery = (tx: Queryable, accountId: string, deliveryId: string, runAt?: Date) =>
  enqueue(tx, { type: DELIVER_JOB, key: `webhook:${deliveryId}:${randomUUID()}`, payload: { accountId, deliveryId }, runAt });

/** A new signing key. For a day both keys sign, so the other side can be changed without losing anything. */
export async function rotateWebhookSecret(db: Db, accountId: string, id: string): Promise<ToolResult<{ secret: string }>> {
  if (!canEncrypt()) return { ok: false, error: new EncryptionKeyMissing().message };
  const secret = newSecret();
  const rows = await db.query(
    `update webhooks set old_secret_enc = secret_enc, old_secret_until = now() + interval '${OLD_SECRET_HOURS} hours', secret_enc = $3, secret_hint = $4, updated_at = now() where id = $1 and mail_account_id = $2 and not sample returning id`,
    [id, accountId, encryptSecret(secret, id), secret.slice(-5)],
  );
  return rows.length ? { ok: true, secret } : { ok: false, error: NOT_FOUND };
}

export async function removeWebhook(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query("delete from webhooks where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;
}

/** Queue a test. One at a time. It is sent even while the webhook is paused, and is tried once. */
export async function sendWebhookTest(db: Db, accountId: string, id: string): Promise<ToolResult<{ deliveryId: string }>> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select sample from webhooks where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) return { ok: false as const, error: NOT_FOUND };
    if (row.sample) return { ok: false as const, error: "This is sample data. There is no server behind it." };
    const waiting = await tx.query("select 1 from webhook_deliveries where webhook_id = $1 and event = $2 and status in ('queued', 'sending')", [id, WEBHOOK_TEST]);
    if (waiting.length) return { ok: false as const, error: "A test is already on its way." };
    const deliveryId = `whd_${randomUUID()}`;
    const payload = { type: WEBHOOK_TEST, timestamp: new Date().toISOString(), data: { message: "This is a test from Inbox app." } };
    await tx.query("insert into webhook_deliveries (id, webhook_id, mail_account_id, event, payload) values ($1,$2,$3,$4,$5)", [deliveryId, id, accountId, WEBHOOK_TEST, JSON.stringify(payload)]);
    await queueDelivery(tx, accountId, deliveryId);
    return { ok: true as const, deliveryId };
  });
}

const DELIVERIES = `select d.*, l.error as last_error, l.http_status as last_status from webhook_deliveries d left join lateral (select error, http_status from webhook_attempts a where a.delivery_id = d.id order by a.id desc limit 1) l on true`;
const toDelivery = (row: any): Delivery => ({
  id: row.id, webhookId: row.webhook_id, event: row.event, payload: row.payload, status: row.status, attempts: row.attempts, nextTryAt: row.next_try_at, createdAt: row.created_at, finishedAt: row.finished_at, lastError: row.last_error, lastStatus: row.last_status,
});
export async function listWebhookDeliveries(db: Queryable, accountId: string, webhookId: string, opts: { status?: DeliveryStatus; limit?: number; offset?: number } = {}): Promise<{ deliveries: Delivery[]; total: number }> {
  const where = "d.webhook_id = $1 and d.mail_account_id = $2 and ($3::text is null or d.status = $3)";
  const args = [webhookId, accountId, opts.status ?? null];
  const rows = await db.query(`${DELIVERIES} where ${where} order by d.created_at desc, d.id limit $4 offset $5`, [...args, Math.min(100, opts.limit ?? 25), opts.offset ?? 0]);
  const [count] = await db.query<{ n: number }>(`select count(*)::int as n from webhook_deliveries d where ${where}`, args);
  return { deliveries: rows.map(toDelivery), total: count?.n ?? 0 };
}
export async function getWebhookDelivery(db: Queryable, accountId: string, id: string): Promise<{ delivery: Delivery; attempts: Attempt[] } | null> {
  const [row] = await db.query(`${DELIVERIES} where d.id = $1 and d.mail_account_id = $2`, [id, accountId]);
  if (!row) return null;
  const attempts = await db.query(`select id::text, number, http_status as "httpStatus", error, answer, duration_ms as "durationMs", created_at as "createdAt" from webhook_attempts where delivery_id = $1 and mail_account_id = $2 order by id`, [id, accountId]);
  return { delivery: toDelivery(row), attempts };
}

/** Send a finished one again, with the same id: the other side can tell it is the same event. */
export async function resendDelivery(db: Db, accountId: string, id: string): Promise<ToolResult> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("select d.status, w.status as webhook, w.sample from webhook_deliveries d join webhooks w on w.id = d.webhook_id where d.id = $1 and d.mail_account_id = $2 for update of d", [id, accountId]);
    if (!row) return { ok: false as const, error: "That delivery was not found." };
    if (row.sample) return { ok: false as const, error: "This is sample data. There is no server behind it." };
    if (["queued", "sending"].includes(row.status)) return { ok: false as const, error: "It is already on its way." };
    if (row.webhook !== "active") return { ok: false as const, error: "Resume the webhook first." };
    await tx.query("update webhook_deliveries set status = 'queued', finished_at = null, next_try_at = null where id = $1", [id]);
    await queueDelivery(tx, accountId, id);
    return { ok: true as const };
  });
}

// ---- worker only -------------------------------------------------------------

export type WebhookRow = { id: string; mail_account_id: string; url: string; status: string; secret_enc: string; old_secret_enc: string | null; old_secret_until: Date | null; failures: number; sample: boolean };
/** The keys that sign now, newest first. Throws EncryptionKeyMissing or SecretUnreadable. */
export const signingKeys = (row: Pick<WebhookRow, "id" | "secret_enc" | "old_secret_enc" | "old_secret_until">, now = new Date()): string[] =>
  [row.secret_enc, ...(row.old_secret_enc && row.old_secret_until && row.old_secret_until > now ? [row.old_secret_enc] : [])].map((stored) => decryptSecret(stored, row.id));
