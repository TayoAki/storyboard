import { randomUUID } from "node:crypto";
import { addDays, DIGEST_SECTIONS, EVERY_DAY, isValidDigestTime, isValidTimeZone, nextAllowedDay, nextDigestRun, zonedTimeToUtc, type DigestSectionId } from "@app/core";
import type { Db, Queryable } from "./db";

/** Named digests: what each contains, when it goes out, and its one job in the queue. Building and sending are in digest.ts. */

export const DIGEST_JOB = "send-digest";
export const MAX_DIGESTS = 10;

export type DigestSettings = {
  name: string;
  enabled: boolean;
  /** Wall-clock time in `timezone`. */
  sendTime: string;
  /** Days it goes out on. 0 is Sunday. */
  weekdays: number[];
  timezone: string;
  sections: DigestSectionId[];
  sendWhenEmpty: boolean;
  /** "all": reports on every rule. "chosen": only on `ruleIds`. */
  ruleScope: "all" | "chosen";
  ruleIds: string[];
};
export type DigestDefinition = DigestSettings & { id: string; accountId: string; createdAt: Date };

export const DEFAULT_DIGEST_SETTINGS: DigestSettings = {
  name: "Daily digest", enabled: false, sendTime: "08:00", weekdays: [...EVERY_DAY], timezone: "UTC", sections: [...DIGEST_SECTIONS], sendWhenEmpty: false, ruleScope: "all", ruleIds: [],
};

const SELECT = `select d.*, coalesce((select array_agg(r.rule_id order by r.rule_id) from digest_rules r where r.digest_id = d.id), '{}') as rule_ids from digest_definitions d`;

const toDefinition = (row: any): DigestDefinition => ({
  id: row.id, accountId: row.mail_account_id, name: row.name, enabled: row.enabled, sendTime: row.send_time, weekdays: row.weekdays, timezone: row.timezone,
  sections: DIGEST_SECTIONS.filter((id) => (row.sections as string[]).includes(id)), sendWhenEmpty: row.send_when_empty, ruleScope: row.rule_scope, ruleIds: row.rule_ids,
  createdAt: row.created_at,
});

/** The account's digests, oldest first. */
export async function listDigestDefinitions(db: Queryable, accountId: string): Promise<DigestDefinition[]> {
  return (await db.query(`${SELECT} where d.mail_account_id = $1 order by d.created_at, d.id`, [accountId])).map(toDefinition);
}

export async function getDigestDefinition(db: Queryable, accountId: string, id: string): Promise<DigestDefinition | null> {
  const row = (await db.query(`${SELECT} where d.id = $2 and d.mail_account_id = $1`, [accountId, id]))[0];
  return row ? toDefinition(row) : null;
}

/** The first digest's settings, or the defaults. Insights counts its days in this time zone. */
export async function getDigestSettings(db: Queryable, accountId: string): Promise<DigestSettings> {
  return (await listDigestDefinitions(db, accountId))[0] ?? { ...DEFAULT_DIGEST_SETTINGS };
}

/** True when this digest reports on the rule. */
export const digestTakesRule = (digest: Pick<DigestSettings, "ruleScope" | "ruleIds">, ruleId: string | null) => digest.ruleScope === "all" || (ruleId !== null && digest.ruleIds.includes(ruleId));
/** The digests that are on and would list an email this rule sends to the digest. */
export const digestsTaking = (digests: DigestDefinition[], ruleId: string | null) => digests.filter((digest) => digest.enabled && digest.sections.includes("items") && digestTakesRule(digest, ruleId));

export type SaveDigestResult = { ok: true; digest: DigestDefinition; next: { day: string; runAt: Date } | null } | { ok: false; code: "not_found" | "name_taken" | "too_many"; reason: string };
const NAME_TAKEN: SaveDigestResult = { ok: false, code: "name_taken", reason: "Another digest already has that name." };
const nameClash = (error: any): SaveDigestResult => {
  if (error?.code === "23505" && error.constraint === "digest_definitions_name") return NAME_TAKEN;
  throw error;
};

function check(settings: DigestSettings): DigestSettings {
  const name = settings.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new Error("Give the digest a name of up to 60 characters");
  if (!isValidDigestTime(settings.sendTime)) throw new Error("Time must look like 08:00");
  if (!isValidTimeZone(settings.timezone)) throw new Error("Unknown time zone");
  const sections = DIGEST_SECTIONS.filter((id) => settings.sections.includes(id));
  if (sections.length === 0) throw new Error("Choose at least one section");
  const weekdays = EVERY_DAY.filter((day) => settings.weekdays.includes(day));
  if (weekdays.length === 0) throw new Error("Choose at least one day of the week");
  return { ...settings, name, sections, weekdays };
}

const columns = (s: DigestSettings) => [s.name, s.enabled, s.sendTime, s.weekdays, s.timezone, s.sections, s.sendWhenEmpty, s.ruleScope];

/** Only the account's own rules are kept; anything else in the list is ignored. */
async function saveRules(tx: Queryable, accountId: string, id: string, settings: DigestSettings): Promise<void> {
  await tx.query("delete from digest_rules where digest_id = $1", [id]);
  if (settings.ruleScope === "chosen") await tx.query("insert into digest_rules (digest_id, rule_id) select $1, id from rules where mail_account_id = $2 and id = any($3)", [id, accountId, settings.ruleIds]);
}

export async function createDigest(db: Db, accountId: string, input: DigestSettings, now = new Date()): Promise<SaveDigestResult> {
  const settings = check(input);
  const id = `digest_${randomUUID()}`;
  return db.tx(async (tx): Promise<SaveDigestResult> => {
    await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
    const [{ n }] = await tx.query("select count(*)::int as n from digest_definitions where mail_account_id = $1", [accountId]);
    if (n >= MAX_DIGESTS) return { ok: false, code: "too_many", reason: `You can have at most ${MAX_DIGESTS} digests.` };
    await tx.query(
      `insert into digest_definitions (id, mail_account_id, name, enabled, send_time, weekdays, timezone, sections, send_when_empty, rule_scope) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, accountId, ...columns(settings)],
    );
    await saveRules(tx, accountId, id, settings);
    return { ok: true, next: await scheduleNextDigest(tx, accountId, id, now), digest: (await getDigestDefinition(tx, accountId, id))! };
  }).catch(nameClash);
}

/** Save a digest's settings and move its scheduled job to match, in one transaction. */
export async function updateDigest(db: Db, accountId: string, id: string, input: DigestSettings, now = new Date()): Promise<SaveDigestResult> {
  const settings = check(input);
  return db.tx(async (tx): Promise<SaveDigestResult> => {
    const rows = await tx.query(
      `update digest_definitions set name = $3, enabled = $4, send_time = $5, weekdays = $6, timezone = $7, sections = $8, send_when_empty = $9, rule_scope = $10, updated_at = now()
       where id = $1 and mail_account_id = $2 returning id`,
      [id, accountId, ...columns(settings)],
    );
    if (rows.length === 0) return { ok: false, code: "not_found", reason: "This digest no longer exists." };
    await saveRules(tx, accountId, id, settings);
    return { ok: true, next: await scheduleNextDigest(tx, accountId, id, now), digest: (await getDigestDefinition(tx, accountId, id))! };
  }).catch(nameClash);
}

/** Delete a digest and its waiting job. What it sent stays in the history, and emails still waiting for it go to any other digest that takes them. */
export async function deleteDigest(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const rows = await tx.query("delete from digest_definitions where id = $1 and mail_account_id = $2 returning id", [id, accountId]);
    if (rows.length === 0) return false;
    await tx.query("delete from jobs where type = $1 and payload->>'digestId' = $2 and status = 'queued'", [DIGEST_JOB, id]);
    return true;
  });
}

export const digestJobKey = (digestId: string, day: string) => `digest:${digestId}:${day}`;

/**
 * Make the queue hold exactly one upcoming job for the digest, or none when it
 * is off. Call inside a transaction.
 *
 * The job key carries the digest and the local date, so there is at most one
 * job per day; a day that already has this digest, or whose job is running now,
 * is passed over. The unique index on `digests` is the final guard.
 */
export async function scheduleNextDigest(tx: Queryable, accountId: string, digestId: string, now = new Date()): Promise<{ day: string; runAt: Date } | null> {
  // Serialise concurrent settings changes and the worker for this account.
  await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
  await tx.query("delete from jobs where type = $1 and payload->>'digestId' = $2 and status = 'queued'", [DIGEST_JOB, digestId]);
  const settings = await getDigestDefinition(tx, accountId, digestId);
  if (!settings?.enabled) return null;

  let next = nextDigestRun(now, settings.sendTime, settings.timezone, settings.weekdays);
  for (let tries = 0; tries < 7; tries++) {
    const taken = await tx.query(
      `select 1 from digests where digest_id = $1 and kind = 'daily' and day = $2
       union all select 1 from jobs where key = $3 and status = 'running'`,
      [digestId, next.day, digestJobKey(digestId, next.day)],
    );
    if (taken.length === 0) break;
    const day = nextAllowedDay(addDays(next.day, 1), settings.weekdays);
    next = { day, runAt: zonedTimeToUtc(day, settings.sendTime, settings.timezone) };
  }
  await tx.query(
    `insert into jobs (type, key, payload, run_at) values ($1, $2, $3, $4)
     on conflict (key) do update set status = 'queued', payload = excluded.payload, run_at = excluded.run_at, attempts = 0, finished_at = null, last_error = null, locked_at = null
       where jobs.status in ('done', 'dead')`,
    [DIGEST_JOB, digestJobKey(digestId, next.day), JSON.stringify({ accountId, digestId, day: next.day }), next.runAt],
  );
  return next;
}

/** The job waiting in the queue for each of the account's digests. */
export async function upcomingDigests(db: Queryable, accountId: string): Promise<Map<string, { day: string; runAt: Date }>> {
  const rows = await db.query(
    "select payload->>'digestId' as id, payload->>'day' as day, run_at from jobs where type = $1 and payload->>'accountId' = $2 and status = 'queued' order by run_at desc", [DIGEST_JOB, accountId]);
  return new Map(rows.map((row) => [row.id, { day: row.day, runAt: row.run_at }]));
}
