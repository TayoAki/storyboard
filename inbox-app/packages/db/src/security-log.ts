import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Queryable } from "./db";
import { enqueue } from "./queue";

/** Sign-in history, known devices and the person's own log of account events. */

/** Account events and sign-in history are removed after this many months. Said on /security/account/log and on the public privacy page. */
export const SECURITY_LOG_MONTHS = 12;
export const SECURITY_TICK = "security-tick";
const TICK_MS = 3600_000;

/** The hourly job behind closures, retention and the limit above. One per hour whoever asks. */
export async function ensureSecurityTick(db: Queryable, now = new Date()): Promise<void> {
  const slot = Math.floor(now.getTime() / TICK_MS) + 1;
  await enqueue(db, { type: SECURITY_TICK, key: `${SECURITY_TICK}:${slot}`, runAt: new Date(slot * TICK_MS) });
}

const hashDevice = (token: string) => createHash("sha256").update(token).digest("hex");
export const newDeviceToken = () => randomBytes(24).toString("base64url");

/**
 * Note a finished sign-in. A browser is recognised by the random cookie it was
 * given the first time. The very first sign-in of a person is not called new.
 */
export async function recordSignIn(
  db: Queryable,
  input: { userId: string; sessionId: string; method: string; secondStep?: "code" | "recovery" | null; userAgent?: string | null; deviceToken: string; now?: Date },
): Promise<{ newDevice: boolean }> {
  const now = input.now ?? new Date();
  const agent = input.userAgent?.slice(0, 400) ?? null;
  const [before] = await db.query<{ known: boolean; any: boolean }>(
    "select exists (select 1 from known_devices where user_id = $1 and token_hash = $2) as known, exists (select 1 from sign_ins where user_id = $1 and kind = 'signed_in') as any",
    [input.userId, hashDevice(input.deviceToken)],
  );
  const newDevice = !before!.known && before!.any;
  await db.query(
    `insert into known_devices (id, user_id, token_hash, user_agent, first_seen_at, last_seen_at) values ($1, $2, $3, $4, $5, $5)
     on conflict (user_id, token_hash) do update set last_seen_at = excluded.last_seen_at, user_agent = excluded.user_agent`,
    [`dev_${randomUUID()}`, input.userId, hashDevice(input.deviceToken), agent, now],
  );
  await db.query("insert into sign_ins (user_id, kind, session_id, method, second_step, user_agent, new_device, at) values ($1, 'signed_in', $2, $3, $4, $5, $6, $7)", [input.userId, input.sessionId, input.method, input.secondStep ?? null, agent, newDevice, now]);
  return { newDevice };
}

/** The first step passed and the second did not: worth knowing about, because someone may have the first. */
export async function recordRefusedCode(db: Queryable, input: { userId: string; method: string; locked: boolean; userAgent?: string | null; now?: Date }): Promise<void> {
  const now = input.now ?? new Date();
  // A lock is noted once, not for every try made while it lasts, so nobody can fill the history by hammering.
  await db.query(
    `insert into sign_ins (user_id, kind, method, user_agent, at) select $1, $2, $3, $4, $5
     where $2 <> 'locked' or not exists (select 1 from sign_ins where user_id = $1 and kind = 'locked' and at > $5::timestamptz - interval '15 minutes')`,
    [input.userId, input.locked ? "locked" : "code_refused", input.method, input.userAgent?.slice(0, 400) ?? null, now],
  );
}

export type SignIn = {
  id: string; kind: "signed_in" | "code_refused" | "locked"; method: string; secondStep: "code" | "recovery" | null; userAgent: string | null;
  newDevice: boolean; acknowledgedAt: Date | null; at: Date; /** Its session is still signed in. */ live: boolean; sessionId: string | null;
};

export async function listSignIns(db: Queryable, userId: string, page: { limit: number; offset: number } = { limit: 50, offset: 0 }): Promise<{ rows: SignIn[]; total: number }> {
  const rows = await db.query(
    `select i.*, (s.id is not null) as live, count(*) over ()::int as total from sign_ins i left join sessions s on s.id = i.session_id and s.user_id = i.user_id and s.expires_at > now()
     where i.user_id = $1 order by i.at desc, i.id desc limit $2 offset $3`,
    [userId, page.limit, page.offset],
  );
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map((row) => ({ id: String(row.id), kind: row.kind, method: row.method, secondStep: row.second_step, userAgent: row.user_agent, newDevice: row.new_device, acknowledgedAt: row.acknowledged_at, at: row.at, live: row.live, sessionId: row.session_id })),
  };
}

/** Sign-ins from a new device the person has not looked at yet. */
export async function openDeviceNotices(db: Queryable, userId: string): Promise<{ id: string; userAgent: string | null; at: Date }[]> {
  const rows = await db.query("select id, user_agent, at from sign_ins where user_id = $1 and new_device and acknowledged_at is null order by at desc limit 20", [userId]);
  return rows.map((row) => ({ id: String(row.id), userAgent: row.user_agent, at: row.at }));
}

export async function acknowledgeSignIn(db: Queryable, userId: string, id: string): Promise<boolean> {
  if (!/^[0-9]{1,18}$/.test(id)) return false;
  return (await db.query("update sign_ins set acknowledged_at = coalesce(acknowledged_at, now()) where id = $1 and user_id = $2 and new_device returning id", [id, userId])).length > 0;
}

export type AccountEvent = { id: string; kind: string; detail: Record<string, unknown>; at: Date };

export async function listAccountEvents(db: Queryable, userId: string, options: { kind?: string; limit?: number; offset?: number } = {}): Promise<{ rows: AccountEvent[]; total: number; kinds: string[] }> {
  const rows = await db.query("select id, kind, detail, at, count(*) over ()::int as total from audit_events where user_id = $1 and ($2::text is null or kind = $2) order by at desc, id desc limit $3 offset $4", [
    userId, options.kind ?? null, options.limit ?? 50, options.offset ?? 0,
  ]);
  const kinds = await db.query<{ kind: string }>("select distinct kind from audit_events where user_id = $1 order by kind", [userId]);
  return { rows: rows.map((row) => ({ id: String(row.id), kind: row.kind, detail: row.detail ?? {}, at: row.at })), total: rows[0]?.total ?? 0, kinds: kinds.map((row) => row.kind) };
}

/** Removes account events and sign-ins past their limit, everyone's, a batch at a time. Also those of nobody (refused sign-ins). */
export async function pruneSecurityLog(db: Queryable, now = new Date(), batch = 1000): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SECURITY_LOG_MONTHS);
  let removed = 0;
  for (const table of ["audit_events", "sign_ins"]) {
    for (let n = batch; n === batch; removed += n) n = (await db.query(`delete from ${table} where id in (select id from ${table} where at < $1 order by at limit $2) returning 1`, [cutoff, batch])).length;
  }
  removed += (await db.query("delete from known_devices where last_seen_at < $1 returning 1", [cutoff])).length;
  return removed;
}
