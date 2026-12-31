import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createSession, newSessionToken, hashSessionToken, type AuthUser, type SignInMethodId } from "./auth";
import type { Db, Queryable } from "./db";
import { canEncrypt, decryptSecret, encryptSecret } from "./notify/secrets";
import { base32Decode, base32Encode, cleanCode, TOTP_SECRET_BYTES, verifyTotp } from "./totp";

/**
 * Two-step sign-in: an authenticator app plus single-use recovery codes.
 *
 * When it is on, the first step (Google, or the development sign-in) creates
 * no session. It leaves a "challenge" with a token of its own in a cookie of
 * its own; only a correct code turns that into a session. The database refuses
 * a session made any other way (migration 400), so a new sign-in method cannot
 * skip the second step by accident.
 *
 * Every check locks the person's row, so a code cannot be used by two requests
 * at once and wrong codes cannot be tried faster by sending them side by side.
 */

export const CHALLENGE_TTL_MS = 10 * 60_000;
export const SETUP_TTL_MS = 30 * 60_000;
/** A confirmation made in this session is good for sensitive actions for this long. */
export const CONFIRMATION_TTL_MS = 10 * 60_000;
export const RECOVERY_CODE_COUNT = 10;
/** Wrong codes allowed per person, counted separately for app codes and recovery codes. */
export const CODE_LIMITS = [{ tries: 5, windowMs: 15 * 60_000 }, { tries: 20, windowMs: 24 * 3600_000 }] as const;

type Env = Record<string, string | undefined>;
const owner = (userId: string) => `two-step:${userId}`;
const hash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Without the server's encryption key the secret could not be stored safely, so the feature is not offered. */
export const twoStepAvailable = (env: Env = process.env): boolean => canEncrypt(env);

export type TwoStepStatus = { enabled: boolean; enabledAt: Date | null; recoveryLeft: number; recoveryTotal: number; recoveryMadeAt: Date | null };

export async function getTwoStep(db: Queryable, userId: string): Promise<TwoStepStatus> {
  const [row] = await db.query(
    `select t.enabled_at, count(c.id)::int as total, count(c.id) filter (where c.used_at is null)::int as unused, max(c.created_at) as made_at
     from user_two_step t left join two_step_recovery_codes c on c.user_id = t.user_id where t.user_id = $1 group by t.enabled_at`,
    [userId],
  );
  return { enabled: Boolean(row), enabledAt: row?.enabled_at ?? null, recoveryLeft: row?.unused ?? 0, recoveryTotal: row?.total ?? 0, recoveryMadeAt: row?.made_at ?? null };
}

// ---- turning it on and off ---------------------------------------------------

/** The key to show on the set-up screen. The same unfinished key is shown again until it expires, so a reload does not break a scanned code. */
export async function beginTwoStepSetup(db: Db, userId: string, now = new Date(), env: Env = process.env): Promise<{ secret: Uint8Array; expiresAt: Date }> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [userId]);
    const open = await readSetup(tx, userId, now, env);
    if (open) return open;
    const secret = randomBytes(TOTP_SECRET_BYTES);
    const expiresAt = new Date(now.getTime() + SETUP_TTL_MS);
    await tx.query(
      `insert into two_step_setups (user_id, secret_enc, created_at, expires_at) values ($1, $2, $3, $4)
       on conflict (user_id) do update set secret_enc = excluded.secret_enc, created_at = excluded.created_at, expires_at = excluded.expires_at`,
      [userId, encryptSecret(base32Encode(secret), owner(userId), env), now, expiresAt],
    );
    return { secret, expiresAt };
  });
}

async function readSetup(db: Queryable, userId: string, now: Date, env: Env): Promise<{ secret: Uint8Array; expiresAt: Date } | null> {
  const [row] = await db.query("select secret_enc, expires_at from two_step_setups where user_id = $1 and expires_at > $2", [userId, now]);
  if (!row) return null;
  try {
    return { secret: base32Decode(decryptSecret(row.secret_enc, owner(userId), env)), expiresAt: row.expires_at };
  } catch {
    return null; // made under another key: a new one is made instead
  }
}

export type EnableResult = { ok: true; recoveryCodes: string[]; sessionsEnded: number } | { ok: false; reason: "expired" } | { ok: false; reason: "already_on" } | Refused;

/**
 * Turn it on (or move it to another phone) with a first code from the app, which proves the app holds the key.
 * Every other session ends: they were made with one step.
 */
export async function enableTwoStep(db: Db, input: { userId: string; sessionId: string; code: string; now?: Date }, env: Env = process.env): Promise<EnableResult> {
  const now = input.now ?? new Date();
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [input.userId]);
    if ((await tx.query("select 1 from user_two_step where user_id = $1", [input.userId])).length) return { ok: false, reason: "already_on" };
    const setup = await readSetup(tx, input.userId, now, env);
    if (!setup) return { ok: false, reason: "expired" };
    const locked = await lockedUntil(tx, input.userId, "code", now);
    if (locked) return { ok: false, reason: "locked", retryAt: locked };
    const step = verifyTotp(setup.secret, input.code, now);
    if (step === null) return refuse(tx, input.userId, "code", now);
    await tx.query("insert into user_two_step (user_id, secret_enc, last_step, enabled_at) values ($1, $2, $3, $4)", [input.userId, encryptSecret(base32Encode(setup.secret), owner(input.userId), env), step, now]);
    await tx.query("delete from two_step_setups where user_id = $1", [input.userId]);
    await tx.query("delete from two_step_failures where user_id = $1", [input.userId]);
    const recoveryCodes = await replaceRecoveryCodes(tx, input.userId, now);
    await confirmSession(tx, input.sessionId, "code", now);
    const ended = await tx.query("delete from sessions where user_id = $1 and id <> $2 returning id", [input.userId, input.sessionId]);
    return { ok: true, recoveryCodes, sessionsEnded: ended.length };
  });
}

/** Turn it off and forget the key and every recovery code. The caller must have checked for a fresh confirmation; the check is repeated here. */
export async function disableTwoStep(db: Db, input: { userId: string; sessionId: string; now?: Date }): Promise<boolean> {
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [input.userId]);
    if (!(await freshness(tx, input)).fresh) return false;
    for (const table of ["user_two_step", "two_step_setups", "two_step_recovery_codes", "two_step_challenges", "two_step_failures"]) await tx.query(`delete from ${table} where user_id = $1`, [input.userId]);
    await tx.query("delete from session_confirmations where session_id in (select id from sessions where user_id = $1)", [input.userId]);
    return true;
  });
}

// ---- recovery codes ----------------------------------------------------------

/** 80 random bits, "abcd-efgh-ijkl-mnop": far too many to guess, so a plain hash is enough to store them. */
const newRecoveryCode = () => base32Encode(randomBytes(10)).toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
const recoveryHash = (userId: string, code: string) => hash(`${userId}:${code}`);

/** What a person types as a recovery code, without dashes and spaces and in lower case. Null when it cannot be one. */
export function cleanRecoveryCode(input: string): string | null {
  const code = input.toLowerCase().replace(/[\s-]/g, "");
  return /^[a-z2-7]{16}$/.test(code) ? code : null;
}

async function replaceRecoveryCodes(tx: Queryable, userId: string, now: Date): Promise<string[]> {
  await tx.query("delete from two_step_recovery_codes where user_id = $1", [userId]);
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  for (const code of codes) await tx.query("insert into two_step_recovery_codes (id, user_id, code_hash, created_at) values ($1, $2, $3, $4)", [`rec_${randomUUID()}`, userId, recoveryHash(userId, cleanRecoveryCode(code)!), now]);
  return codes;
}

/** A new set, shown once. The old ones stop working. Null without a fresh confirmation, or when two-step sign-in is off. */
export async function renewRecoveryCodes(db: Db, input: { userId: string; sessionId: string; now?: Date }): Promise<string[] | null> {
  const now = input.now ?? new Date();
  return db.tx(async (tx) => {
    const [on] = await tx.query("select 1 from user_two_step where user_id = $1 for update", [input.userId]);
    return on && (await freshness(tx, input)).fresh ? replaceRecoveryCodes(tx, input.userId, now) : null;
  });
}

// ---- checking a code ---------------------------------------------------------

type Refused = { ok: false; reason: "wrong"; triesLeft: number } | { ok: false; reason: "locked"; retryAt: Date } | { ok: false; reason: "unreadable" | "off" };
export type CodeCheck = { ok: true; via: "code" | "recovery"; recoveryLeft: number } | Refused;

/** When another try is allowed again, or null when one is allowed now. */
async function lockedUntil(db: Queryable, userId: string, kind: "code" | "recovery", now: Date): Promise<Date | null> {
  let until: Date | null = null;
  for (const { tries, windowMs } of CODE_LIMITS) {
    // The oldest of the last `tries` failures: once it leaves the window there is room for one more.
    const [row] = await db.query<{ at: Date }>("select at from two_step_failures where user_id = $1 and kind = $2 and at > $3 order by at desc offset $4 limit 1", [userId, kind, new Date(now.getTime() - windowMs), tries - 1]);
    if (!row) continue;
    const free = new Date(row.at.getTime() + windowMs);
    if (!until || free > until) until = free;
  }
  return until;
}

async function refuse(tx: Queryable, userId: string, kind: "code" | "recovery", now: Date): Promise<Refused> {
  await tx.query("insert into two_step_failures (user_id, kind, at) values ($1, $2, $3)", [userId, kind, now]);
  await tx.query("delete from two_step_failures where user_id = $1 and at < $2", [userId, new Date(now.getTime() - CODE_LIMITS[1].windowMs)]);
  const retryAt = await lockedUntil(tx, userId, kind, now);
  if (retryAt) return { ok: false, reason: "locked", retryAt };
  const [row] = await tx.query<{ n: number }>("select count(*)::int as n from two_step_failures where user_id = $1 and kind = $2 and at > $3", [userId, kind, new Date(now.getTime() - CODE_LIMITS[0].windowMs)]);
  return { ok: false, reason: "wrong", triesLeft: CODE_LIMITS[0].tries - (row?.n ?? 0) };
}

/** Uses up an app code or a recovery code. Must run in a transaction: the person's row stays locked until it ends. */
async function useCode(tx: Queryable, userId: string, input: string, now: Date, env: Env): Promise<CodeCheck> {
  const [row] = await tx.query<{ secret_enc: string; last_step: string }>("select secret_enc, last_step from user_two_step where user_id = $1 for update", [userId]);
  if (!row) return { ok: false, reason: "off" };
  const recovery = cleanRecoveryCode(input);
  const kind = recovery ? "recovery" : "code";
  const locked = await lockedUntil(tx, userId, kind, now);
  if (locked) return { ok: false, reason: "locked", retryAt: locked };
  const left = async () => (await tx.query<{ n: number }>("select count(*)::int as n from two_step_recovery_codes where user_id = $1 and used_at is null", [userId]))[0]!.n;
  if (recovery) {
    const used = await tx.query("update two_step_recovery_codes set used_at = $3 where user_id = $1 and code_hash = $2 and used_at is null returning id", [userId, recoveryHash(userId, recovery), now]);
    if (used.length === 0) return refuse(tx, userId, kind, now);
  } else {
    if (!cleanCode(input)) return refuse(tx, userId, kind, now);
    let secret: Uint8Array;
    try {
      secret = base32Decode(decryptSecret(row.secret_enc, owner(userId), env));
    } catch {
      // The server's key is missing or changed. Never let someone in because a code could not be checked.
      return { ok: false, reason: "unreadable" };
    }
    const step = verifyTotp(secret, input, now, Number(row.last_step));
    if (step === null) return refuse(tx, userId, kind, now);
    await tx.query("update user_two_step set last_step = $2 where user_id = $1", [userId, step]);
  }
  await tx.query("delete from two_step_failures where user_id = $1", [userId]);
  return { ok: true, via: kind, recoveryLeft: await left() };
}

// ---- the second step of signing in -------------------------------------------

/** The token for the cookie that remembers the first step passed, or null when this person has no second step. */
export async function createTwoStepChallenge(db: Queryable, input: { userId: string; method: SignInMethodId; userAgent?: string | null; now?: Date }): Promise<{ token: string; expiresAt: Date } | null> {
  const now = input.now ?? new Date();
  if ((await db.query("select 1 from user_two_step where user_id = $1", [input.userId])).length === 0) return null;
  await db.query("delete from two_step_challenges where expires_at <= $1", [now]);
  const token = newSessionToken();
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
  await db.query("insert into two_step_challenges (id, user_id, token_hash, method, user_agent, created_at, expires_at) values ($1, $2, $3, $4, $5, $6, $7)", [
    `chal_${randomUUID()}`, input.userId, hashSessionToken(token), input.method, input.userAgent?.slice(0, 400) ?? null, now, expiresAt,
  ]);
  return { token, expiresAt };
}

const CHALLENGE = "from two_step_challenges c join users u on u.id = c.user_id where c.token_hash = $1 and c.expires_at > $2";

/** Whose sign-in a challenge token belongs to. Says nothing beyond the address, which the person has just proved is theirs. */
export async function findTwoStepChallenge(db: Queryable, token: string | null | undefined, now = new Date()): Promise<{ user: AuthUser; method: SignInMethodId } | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db.query(`select u.id, u.email, u.name, c.method ${CHALLENGE}`, [hashSessionToken(token), now]);
  return row ? { user: { id: row.id, email: row.email, name: row.name }, method: row.method } : null;
}

export async function dropTwoStepChallenge(db: Queryable, token: string | null | undefined): Promise<void> {
  if (token) await db.query("delete from two_step_challenges where token_hash = $1", [hashSessionToken(token)]);
}

export type PassedChallenge = { ok: true; userId: string; method: SignInMethodId; via: "code" | "recovery"; recoveryLeft: number; session: { id: string; token: string; expiresAt: Date } };
export type ChallengeResult = PassedChallenge | { ok: false; reason: "no_challenge" } | (Refused & { userId: string; method: SignInMethodId });

/** Finish a sign-in: use up the code, use up the challenge and create the session, all or nothing. */
export async function passTwoStepChallenge(db: Db, input: { token: string | null; code: string; userAgent?: string | null; now?: Date }, env: Env = process.env): Promise<ChallengeResult> {
  const now = input.now ?? new Date();
  if (!input.token || input.token.length > 200) return { ok: false, reason: "no_challenge" };
  return db.tx(async (tx) => {
    const [row] = await tx.query<{ id: string; user_id: string; method: SignInMethodId }>(`select c.id, c.user_id, c.method ${CHALLENGE} for update of c`, [hashSessionToken(input.token!), now]);
    if (!row) return { ok: false, reason: "no_challenge" };
    const check = await useCode(tx, row.user_id, input.code, now, env);
    if (!check.ok) return { ...check, userId: row.user_id, method: row.method };
    await tx.query("delete from two_step_challenges where id = $1", [row.id]);
    await tx.query("select set_config('app.second_step_user', $1, true)", [row.user_id]);
    const session = await createSession(tx, { userId: row.user_id, method: row.method, userAgent: input.userAgent, now });
    await confirmSession(tx, session.id, check.via, now);
    return { ok: true, userId: row.user_id, method: row.method, via: check.via, recoveryLeft: check.recoveryLeft, session };
  });
}

// ---- confirming a sensitive action -------------------------------------------

async function confirmSession(db: Queryable, sessionId: string, via: "code" | "recovery", now: Date): Promise<void> {
  await db.query("insert into session_confirmations (session_id, confirmed_at, via) values ($1, $2, $3) on conflict (session_id) do update set confirmed_at = excluded.confirmed_at, via = excluded.via", [sessionId, now, via]);
}

/** Someone already signed in proves they are still there with a code. */
export async function confirmWithCode(db: Db, input: { userId: string; sessionId: string; code: string; now?: Date }, env: Env = process.env): Promise<CodeCheck> {
  const now = input.now ?? new Date();
  return db.tx(async (tx) => {
    const check = await useCode(tx, input.userId, input.code, now, env);
    if (check.ok) await confirmSession(tx, input.sessionId, check.via, now);
    return check;
  });
}

export type Freshness = { fresh: true; until: Date } | { fresh: false; /** What makes it fresh: a code, or signing in again. */ needs: "code" | "sign_in" };

/**
 * Whether this session was confirmed recently enough for a sensitive action:
 * with a code when two-step sign-in is on, otherwise by having just signed in.
 */
export async function freshness(db: Queryable, input: { userId: string; sessionId: string; now?: Date }): Promise<Freshness> {
  const now = input.now ?? new Date();
  const [row] = await db.query<{ two_step: boolean; confirmed_at: Date | null; created_at: Date }>(
    `select exists (select 1 from user_two_step where user_id = s.user_id) as two_step, c.confirmed_at, s.created_at
     from sessions s left join session_confirmations c on c.session_id = s.id where s.id = $1 and s.user_id = $2`,
    [input.sessionId, input.userId],
  );
  const at = row?.two_step ? row.confirmed_at : row?.created_at;
  const until = at ? new Date(at.getTime() + CONFIRMATION_TTL_MS) : null;
  return until && until > now ? { fresh: true, until } : { fresh: false, needs: row?.two_step ? "code" : "sign_in" };
}
