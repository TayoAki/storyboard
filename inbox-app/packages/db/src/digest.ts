import { randomUUID } from "node:crypto";
import {
  addDays, buildDigest, DIGEST_SECTIONS, isValidDigestTime, isValidTimeZone, localDay, nextDigestRun, zonedTimeToUtc,
  type Digest, type DigestData, type DigestSectionId,
} from "@app/core";
import type { Db, Queryable } from "./db";
import type { MailAccount } from "./repo";

export const DIGEST_JOB = "send-digest";
export const DIGEST_TEST_JOB = "send-test-digest";

export type DigestSettings = { enabled: boolean; sendTime: string; timezone: string; sections: DigestSectionId[]; sendWhenEmpty: boolean };
export const DEFAULT_DIGEST_SETTINGS: DigestSettings = { enabled: false, sendTime: "08:00", timezone: "UTC", sections: [...DIGEST_SECTIONS], sendWhenEmpty: false };

export type DigestRow = {
  id: string; kind: "daily" | "test"; day: string; status: string; recipient: string; subject: string | null; body: string | null;
  content: Pick<Digest, "sections" | "totals"> | null; period_start: Date | null; period_end: Date | null; note: string | null; created_at: Date; sent_at: Date | null;
};

export async function getDigestSettings(db: Queryable, accountId: string): Promise<DigestSettings> {
  const row = (await db.query("select * from digest_settings where mail_account_id = $1", [accountId]))[0];
  if (!row) return { ...DEFAULT_DIGEST_SETTINGS };
  const sections = DIGEST_SECTIONS.filter((id) => (row.sections as string[]).includes(id));
  return { enabled: row.enabled, sendTime: row.send_time, timezone: row.timezone, sections, sendWhenEmpty: row.send_when_empty };
}

/** Save the settings and move the scheduled job to match, in one transaction. */
export async function saveDigestSettings(db: Db, accountId: string, settings: DigestSettings, now = new Date()): Promise<{ day: string; runAt: Date } | null> {
  if (!isValidDigestTime(settings.sendTime)) throw new Error("Time must look like 08:00");
  if (!isValidTimeZone(settings.timezone)) throw new Error("Unknown time zone");
  const sections = DIGEST_SECTIONS.filter((id) => settings.sections.includes(id));
  if (sections.length === 0) throw new Error("Choose at least one section");
  return db.tx(async (tx) => {
    await tx.query(
      `insert into digest_settings (mail_account_id, enabled, send_time, timezone, sections, send_when_empty)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (mail_account_id) do update set enabled = excluded.enabled, send_time = excluded.send_time,
         timezone = excluded.timezone, sections = excluded.sections, send_when_empty = excluded.send_when_empty, updated_at = now()`,
      [accountId, settings.enabled, settings.sendTime, settings.timezone, sections, settings.sendWhenEmpty],
    );
    return scheduleNextDigest(tx, accountId, now);
  });
}

export const digestJobKey = (accountId: string, day: string) => `digest:${accountId}:${day}`;

/**
 * Make the queue hold exactly one upcoming digest job for the account, or none
 * when the digest is off. Call inside a transaction.
 *
 * The job key carries the account and the local date, so there is at most one
 * job per day; a day that already has a digest, or whose job is running now, is
 * passed over. The unique index on `digests` is the final guard.
 */
export async function scheduleNextDigest(tx: Queryable, accountId: string, now = new Date()): Promise<{ day: string; runAt: Date } | null> {
  // Serialise concurrent settings changes and the worker for this account.
  await tx.query("select id from mail_accounts where id = $1 for update", [accountId]);
  await tx.query("delete from jobs where type = $1 and payload->>'accountId' = $2 and status = 'queued'", [DIGEST_JOB, accountId]);
  const settings = await getDigestSettings(tx, accountId);
  if (!settings.enabled) return null;

  let next = nextDigestRun(now, settings.sendTime, settings.timezone);
  for (let tries = 0; tries < 7; tries++) {
    const taken = await tx.query(
      `select 1 from digests where mail_account_id = $1 and kind = 'daily' and day = $2
       union all select 1 from jobs where key = $3 and status = 'running'`,
      [accountId, next.day, digestJobKey(accountId, next.day)],
    );
    if (taken.length === 0) break;
    const day = addDays(next.day, 1);
    next = { day, runAt: zonedTimeToUtc(day, settings.sendTime, settings.timezone) };
  }
  await tx.query(
    `insert into jobs (type, key, payload, run_at) values ($1, $2, $3, $4)
     on conflict (key) do update set status = 'queued', payload = excluded.payload, run_at = excluded.run_at, attempts = 0, finished_at = null, last_error = null, locked_at = null
       where jobs.status in ('done', 'dead')`,
    [DIGEST_JOB, digestJobKey(accountId, next.day), JSON.stringify({ accountId, day: next.day }), next.runAt],
  );
  return next;
}

/** The digest job waiting in the queue, if any. */
export async function upcomingDigest(db: Queryable, accountId: string): Promise<{ day: string; runAt: Date } | null> {
  const row = (await db.query("select payload->>'day' as day, run_at from jobs where type = $1 and payload->>'accountId' = $2 and status = 'queued' order by run_at limit 1", [DIGEST_JOB, accountId]))[0];
  return row ? { day: row.day, runAt: row.run_at } : null;
}

/** A daily digest covers the time since the previous one, or the last 24 hours. */
export async function digestPeriod(db: Queryable, accountId: string, now = new Date()): Promise<{ start: Date; end: Date }> {
  const previous = (await db.query<{ period_end: Date }>(
    "select period_end from digests where mail_account_id = $1 and kind = 'daily' and status in ('sent', 'skipped') and period_end is not null order by period_end desc limit 1",
    [accountId],
  ))[0];
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  const weekAgo = now.getTime() - 7 * 24 * 3600_000;
  const start = previous && previous.period_end.getTime() > weekAgo && previous.period_end < now ? previous.period_end : dayAgo;
  return { start, end: now };
}

/** Everything the digest reports, read from real rows for one account and period. */
export async function loadDigestData(db: Queryable, accountId: string, start: Date, end: Date): Promise<DigestData> {
  const range = [accountId, start, end];
  const [counts] = await db.query(
    `select count(*)::int as processed, count(*) filter (where status = 'no_match')::int as no_match
     from decisions where mail_account_id = $1 and created_at >= $2 and created_at < $3 and not (status = 'skipped' and rule_id is null)`,
    range,
  );
  const applied = `from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'applied' and a.applied_at >= $2 and a.applied_at < $3`;
  const byRule = await db.query(
    `select coalesce(d.rule_name, 'Deleted rule') as rule_name, count(distinct d.id)::int as emails,
       (array_agg(d.subject order by a.applied_at desc, d.id))[1] as subject, (array_agg(d.from_email order by a.applied_at desc, d.id))[1] as from_email
     ${applied} group by 1`,
    range,
  );
  const byAction = await db.query(`select coalesce(d.rule_name, 'Deleted rule') as rule_name, a.type, count(*)::int as n ${applied} group by 1, 2`, range);
  const waiting = await db.query(
    `select d.from_email, d.subject, d.rule_name, a.type, a.params->>'to' as "to"
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval' order by d.created_at, a.position`,
    [accountId],
  );
  const failed = await db.query(
    `select d.from_email, d.subject, d.rule_name, a.type, a.error
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3 and a.status in ('failed', 'unknown') order by d.created_at, a.position`,
    range,
  );
  const [dead] = await db.query(
    "select count(*)::int as n from jobs where payload->>'accountId' = $1 and status = 'dead' and finished_at >= $2 and finished_at < $3",
    range,
  );
  const leads = await db.query(`select a.params->>'to' as "to", d.rule_name ${applied} and a.type = 'send_lead_email' order by a.applied_at, a.id`, range);

  return {
    processed: counts.processed,
    noMatch: counts.no_match,
    handled: byRule.map((rule) => ({
      ruleName: rule.rule_name,
      emails: rule.emails,
      actions: byAction.filter((row) => row.rule_name === rule.rule_name).map((row) => ({ type: row.type, count: row.n })),
      examples: [{ from: rule.from_email, subject: rule.subject }],
    })),
    waiting: waiting.map((row) => ({ from: row.from_email, subject: row.subject, ruleName: row.rule_name, action: row.type, to: row.to })),
    failed: failed.map((row) => ({ from: row.from_email, subject: row.subject, ruleName: row.rule_name, action: row.type, error: row.error })),
    deadJobs: dead.n,
    leads: leads.map((row) => ({ to: row.to ?? "unknown address", ruleName: row.rule_name })),
  };
}

/** Build the digest for "now" without sending or recording anything. */
export async function composeDigest(
  db: Queryable, accountId: string, settings: DigestSettings, now = new Date(), fixed?: { day?: string; period?: { start: Date; end: Date } },
): Promise<{ digest: Digest; period: { start: Date; end: Date } }> {
  const period = fixed?.period ?? (await digestPeriod(db, accountId, now));
  const data = await loadDigestData(db, accountId, period.start, period.end);
  const digest = buildDigest(data, {
    day: fixed?.day ?? localDay(now, settings.timezone), periodStart: period.start, periodEnd: period.end, timezone: settings.timezone, sections: settings.sections,
  });
  return { digest, period };
}

const DIGEST_COLUMNS = "id, kind, to_char(day, 'YYYY-MM-DD') as day, status, recipient, subject, body, content, period_start, period_end, note, created_at, sent_at";

export async function listDigests(db: Queryable, accountId: string, limit = 30): Promise<DigestRow[]> {
  return db.query<DigestRow>(`select ${DIGEST_COLUMNS} from digests where mail_account_id = $1 order by created_at desc limit $2`, [accountId, limit]);
}

/**
 * Claim the day before sending. Returns the new row's id, or null when a
 * digest for that day already exists (in which case nothing may be sent). A
 * row left in "sending" by an interrupted run is marked unconfirmed, never resent.
 */
export async function reserveDailyDigest(db: Queryable, account: MailAccount, day: string, digest: Digest, period: { start: Date; end: Date }): Promise<string | null> {
  const id = `dig_${randomUUID()}`;
  const rows = await db.query(
    `insert into digests (id, mail_account_id, kind, day, status, recipient, subject, body, content, period_start, period_end)
     values ($1, $2, 'daily', $3, 'sending', $4, $5, $6, $7, $8, $9)
     on conflict (mail_account_id, day) where kind = 'daily' do nothing returning id`,
    [id, account.id, day, account.email, digest.subject, digest.text, JSON.stringify({ sections: digest.sections, totals: digest.totals }), period.start, period.end],
  );
  if (rows.length > 0) return id;
  await db.query(
    `update digests set status = 'unknown', note = 'Interrupted while sending. Not sent again, to avoid a duplicate.'
     where mail_account_id = $1 and kind = 'daily' and day = $2 and status = 'sending'`,
    [account.id, day],
  );
  return null;
}

export async function finishDigest(db: Queryable, id: string, result: { status: "sent" | "skipped" | "failed" | "unknown"; note?: string; providerMessageId?: string }): Promise<void> {
  await db.query(
    `update digests set status = $2, note = $3, provider_message_id = $4, sent_at = case when $2 = 'sent' then now() else null end where id = $1`,
    [id, result.status, result.note ?? null, result.providerMessageId ?? null],
  );
}

/** Queue a one-off digest to the account's own address ("Send one now"). */
export async function requestTestDigest(db: Db, account: MailAccount, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  return db.tx(async (tx) => {
    await tx.query("select id from mail_accounts where id = $1 for update", [account.id]);
    const busy = await tx.query("select 1 from digests where mail_account_id = $1 and kind = 'test' and status in ('queued', 'sending')", [account.id]);
    if (busy.length > 0) return { ok: false as const, reason: "A test digest is already on its way" };
    const settings = await getDigestSettings(tx, account.id);
    const id = `dig_${randomUUID()}`;
    await tx.query("insert into digests (id, mail_account_id, kind, day, status, recipient) values ($1, $2, 'test', $3, 'queued', $4)", [
      id, account.id, localDay(now, settings.timezone), account.email,
    ]);
    await tx.query("insert into jobs (type, key, payload, max_attempts) values ($1, $2, $3, 3)", [
      DIGEST_TEST_JOB, `digest-test:${account.id}:${id}`, JSON.stringify({ accountId: account.id, digestId: id }),
    ]);
    return { ok: true as const, id };
  });
}

/**
 * Move a queued test digest to "sending". Returns false when it was already
 * attempted; an interrupted attempt is marked unconfirmed, never resent.
 */
export async function claimTestDigest(db: Queryable, accountId: string, digestId: string, digest: Digest, period: { start: Date; end: Date }): Promise<boolean> {
  const rows = await db.query(
    `update digests set status = 'sending', subject = $3, body = $4, content = $5, period_start = $6, period_end = $7
     where id = $1 and mail_account_id = $2 and kind = 'test' and status = 'queued' returning id`,
    [digestId, accountId, digest.subject, digest.text, JSON.stringify({ sections: digest.sections, totals: digest.totals }), period.start, period.end],
  );
  if (rows.length > 0) return true;
  await db.query(
    "update digests set status = 'unknown', note = 'Interrupted while sending. Not sent again, to avoid a duplicate.' where id = $1 and mail_account_id = $2 and status = 'sending'",
    [digestId, accountId],
  );
  return false;
}
