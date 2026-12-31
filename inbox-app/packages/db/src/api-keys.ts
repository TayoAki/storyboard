import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { may, scopeNeed } from "@app/core";
import { currentActor, type Actor } from "./actor";
import type { Db, Queryable } from "./db";
import { memberAccess } from "./mailboxes";
import { planLimitProblem } from "./billing/limits";

/**
 * API keys for the developer API. A key is shown once, when it is made; the
 * database keeps only its SHA-256 and a short prefix that is safe to show.
 * A key belongs to one mail account and can do only what its scopes name. It
 * acts for the person who made it: at every use its scopes are cut down to
 * what that person may do in the mailbox at that moment, and when they are no
 * longer in it the key does not work at all.
 */

export const API_SCOPES = ["read", "rules:write", "review:write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** Keys an account may hold at once (revoked keys do not count). */
export const MAX_API_KEYS = 20;
/** Requests a key may make per minute. Stored on the key when it is made. */
export const API_RATE_LIMIT_PER_MINUTE = 120;
export const API_KEY_NAME_MAX = 60;
/** An expiry may be at most this far ahead. */
export const API_KEY_MAX_LIFETIME_DAYS = 366;

const TOKEN = /^ibx_[0-9a-f]{10}_[A-Za-z0-9_-]{43}$/;
const PREFIX_LENGTH = 14; // "ibx_" and ten hex characters

export type ApiKey = {
  id: string;
  accountId: string;
  name: string;
  prefix: string;
  scopes: ApiScope[];
  rateLimit: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  useCount: number;
  rotatedFrom: string | null;
  /** The person it acts for. */
  createdBy: string;
  createdAt: Date;
  /** active | expired | revoked */
  state: "active" | "expired" | "revoked";
};

const COLUMNS = "id, mail_account_id, name, prefix, scopes, rate_limit, expires_at, revoked_at, last_used_at, use_count, rotated_from, created_by, created_at";

function toKey(row: any, now = new Date()): ApiKey {
  const expired = row.expires_at != null && new Date(row.expires_at) <= now;
  return {
    id: row.id, accountId: row.mail_account_id, name: row.name, prefix: row.prefix, scopes: row.scopes, rateLimit: row.rate_limit,
    expiresAt: row.expires_at, revokedAt: row.revoked_at, lastUsedAt: row.last_used_at, useCount: Number(row.use_count),
    rotatedFrom: row.rotated_from, createdBy: row.created_by, createdAt: row.created_at,
    state: row.revoked_at ? "revoked" : expired ? "expired" : "active",
  };
}

export const hashApiKey = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** A new key: 256 random bits after a public id. Returned once; only the hash is kept. */
export function generateApiKey(): { token: string; prefix: string; hash: string } {
  const token = `ibx_${randomBytes(5).toString("hex")}_${randomBytes(32).toString("base64url")}`;
  return { token, prefix: token.slice(0, PREFIX_LENGTH), hash: hashApiKey(token) };
}

/** True when the text has the shape of a key. Says nothing about whether it exists. */
export const looksLikeApiKey = (token: string) => TOKEN.test(token);

export class ApiKeyError extends Error {
  constructor(public code: "limit" | "invalid", message: string) {
    super(message);
    this.name = "ApiKeyError";
  }
}

export type NewApiKey = { name: string; scopes: ApiScope[]; expiresAt?: Date | null };

function checkNew(input: NewApiKey, now = new Date()): NewApiKey {
  const name = input.name.trim();
  if (!name || name.length > API_KEY_NAME_MAX) throw new ApiKeyError("invalid", `Give the key a name of at most ${API_KEY_NAME_MAX} characters.`);
  const scopes = API_SCOPES.filter((scope) => input.scopes.includes(scope));
  if (scopes.length === 0 || input.scopes.some((scope) => !API_SCOPES.includes(scope))) throw new ApiKeyError("invalid", "Choose at least one thing the key may do.");
  const expiresAt = input.expiresAt ?? null;
  if (expiresAt) {
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) throw new ApiKeyError("invalid", "The expiry date must be in the future.");
    if (expiresAt.getTime() - now.getTime() > API_KEY_MAX_LIFETIME_DAYS * 86_400_000) throw new ApiKeyError("invalid", "A key can last at most a year. Leave the date empty for a key that does not expire.");
  }
  return { name, scopes, expiresAt };
}

/** A person can only give a key what they may do themselves. */
function withinOwnRights(actor: Actor | null, scopes: ApiScope[]): void {
  const beyond = actor ? scopes.filter((scope) => !may(actor, scopeNeed(scope))) : [];
  if (beyond.length) throw new ApiKeyError("invalid", `Your role in this mailbox does not allow: ${beyond.join(", ")}. A key can never do more than the person who made it.`);
}

/** The key acts for the person the request is for; made outside a request (a script), for the mailbox's owner. */
async function insertKey(tx: Queryable, accountId: string, input: NewApiKey, rotatedFrom: string | null): Promise<{ key: ApiKey; token: string }> {
  // One account's keys are counted and added one at a time, so two requests cannot both take the last place.
  await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
  const [held] = await tx.query<{ n: number }>("select count(*)::int as n from api_keys where mail_account_id = $1 and revoked_at is null", [accountId]);
  if ((held?.n ?? 0) >= MAX_API_KEYS) throw new ApiKeyError("limit", `An account can have at most ${MAX_API_KEYS} keys. Revoke one you no longer use first.`);
  // Replacing a key adds none.
  const full = rotatedFrom ? null : await planLimitProblem(tx, accountId, "apiKeys");
  if (full) throw new ApiKeyError("limit", full);
  const made = generateApiKey();
  const [row] = await tx.query(
    `insert into api_keys (id, mail_account_id, name, prefix, key_hash, scopes, rate_limit, expires_at, rotated_from, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10, (select user_id from mail_accounts where id = $2))) returning ${COLUMNS}`,
    [`key_${randomUUID()}`, accountId, input.name, made.prefix, made.hash, input.scopes, API_RATE_LIMIT_PER_MINUTE, input.expiresAt ?? null, rotatedFrom, currentActor()?.userId ?? null],
  );
  return { key: toKey(row), token: made.token };
}

/** Make a key. `token` is the only time the key itself is available. Throws ApiKeyError. */
export async function createApiKey(db: Db, accountId: string, input: NewApiKey): Promise<{ key: ApiKey; token: string }> {
  const checked = checkNew(input);
  withinOwnRights(currentActor(), checked.scopes);
  return db.tx((tx) => insertKey(tx, accountId, checked, null));
}

/** Every key of the account, newest first, revoked ones included. */
export async function listApiKeys(db: Queryable, accountId: string): Promise<ApiKey[]> {
  return (await db.query(`select ${COLUMNS} from api_keys where mail_account_id = $1 order by created_at desc, id`, [accountId])).map((row) => toKey(row));
}

export async function getApiKey(db: Queryable, accountId: string, id: string): Promise<ApiKey | null> {
  const [row] = await db.query(`select ${COLUMNS} from api_keys where id = $1 and mail_account_id = $2`, [id, accountId]);
  return row ? toKey(row) : null;
}

/** Whether the person the request is for may replace, rename or stop this key: their own, or any as an admin. */
const manageable = "($3::text is null or created_by = $3)";
const onlyOwn = (): string | null => {
  const actor = currentActor();
  return !actor || may(actor, "team") ? null : actor.userId;
};

/** Stop a key working, at once. False when it is not the account's or was already revoked. */
export async function revokeApiKey(db: Queryable, accountId: string, id: string): Promise<boolean> {
  return (await db.query(`update api_keys set revoked_at = now() where id = $1 and mail_account_id = $2 and ${manageable} and revoked_at is null returning id`, [id, accountId, onlyOwn()])).length > 0;
}

export async function renameApiKey(db: Queryable, accountId: string, id: string, name: string): Promise<boolean> {
  const clean = name.trim();
  if (!clean || clean.length > API_KEY_NAME_MAX) throw new ApiKeyError("invalid", `Give the key a name of at most ${API_KEY_NAME_MAX} characters.`);
  return (await db.query(`update api_keys set name = $4 where id = $1 and mail_account_id = $2 and ${manageable} returning id`, [id, accountId, onlyOwn(), clean])).length > 0;
}

/**
 * Replace a key with a new one that has the same name, scopes and expiry. The
 * old key stops working in the same transaction. The new one acts for the
 * person who asked, so replacing a colleague's key never hands over their
 * rights. Null when the key is not theirs to replace, or is revoked already.
 */
export async function rotateApiKey(db: Db, accountId: string, id: string): Promise<{ key: ApiKey; token: string } | null> {
  return db.tx(async (tx) => {
    const [old] = await tx.query(`update api_keys set revoked_at = now() where id = $1 and mail_account_id = $2 and ${manageable} and revoked_at is null returning ${COLUMNS}`, [id, accountId, onlyOwn()]);
    if (!old) return null;
    withinOwnRights(currentActor(), old.scopes);
    const expiresAt = old.expires_at && new Date(old.expires_at) > new Date() ? old.expires_at : null;
    return insertKey(tx, accountId, { name: old.name, scopes: old.scopes, expiresAt }, old.id);
  });
}

export type ApiKeyCheck =
  /** `key.scopes` holds only what the key may do right now; `actor` is the person it acts for. */
  | { ok: true; key: ApiKey; actor: Actor }
  | { ok: false; reason: "malformed" | "unknown" | "revoked" | "expired" };

/**
 * Find the key a request presented. The row is found by the key's public
 * prefix; the secret part is then compared as two SHA-256 digests in constant
 * time, so the comparison's duration says nothing about how close a guess was.
 */
export async function verifyApiKey(db: Queryable, token: string): Promise<ApiKeyCheck> {
  if (!looksLikeApiKey(token)) return { ok: false, reason: "malformed" };
  const [row] = await db.query(`select ${COLUMNS}, key_hash from api_keys where prefix = $1`, [token.slice(0, PREFIX_LENGTH)]);
  const presented = Buffer.from(hashApiKey(token), "hex");
  // With no such prefix, compare against a digest that cannot match, so both paths do the same work.
  const stored = Buffer.from(row?.key_hash ?? "00".repeat(32), "hex");
  const same = stored.length === presented.length && timingSafeEqual(stored, presented);
  if (!row || !same) return { ok: false, reason: "unknown" };
  const key = toKey(row);
  if (key.state !== "active") return { ok: false, reason: key.state };
  const actor = await memberAccess(db, key.createdBy, key.accountId);
  if (!actor) return { ok: false, reason: "revoked" };
  return { ok: true, actor, key: { ...key, scopes: key.scopes.filter((scope) => may(actor, scopeNeed(scope))) } };
}

export type RateLimitState = { allowed: boolean; limit: number; remaining: number; /** Seconds until the count starts again. */ resetSeconds: number };

/**
 * Count one request against the key's minute and say whether it may go ahead.
 * The count lives in Postgres, so every web process shares it. Also records
 * that the key was used.
 */
export async function takeApiRateLimit(db: Queryable, key: Pick<ApiKey, "id" | "rateLimit">): Promise<RateLimitState> {
  const [row] = await db.query<{ count: number; reset: number }>(
    `with used as (update api_keys set last_used_at = now(), use_count = use_count + 1 where id = $1)
     insert into api_rate_windows (key_id, window_start, count) values ($1, date_trunc('minute', now()), 1)
     on conflict (key_id, window_start) do update set count = api_rate_windows.count + 1
     returning count, ceil(extract(epoch from (window_start + interval '1 minute' - now())))::int as reset`,
    [key.id],
  );
  const count = row?.count ?? 1;
  return { allowed: count <= key.rateLimit, limit: key.rateLimit, remaining: Math.max(key.rateLimit - count, 0), resetSeconds: Math.max(row?.reset ?? 60, 1) };
}
