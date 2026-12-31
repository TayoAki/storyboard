import { randomUUID } from "node:crypto";
import { buildDigest, digestGapDays, localDay, type Digest, type DigestData } from "@app/core";
import type { Db, Queryable } from "./db";
import type { DigestDefinition } from "./digest-definitions";
import { claimDigestItems, closeDigestItems, itemsForDigest, type DigestItem } from "./digest-items";
import type { MailAccount } from "./repo";

export * from "./digest-definitions";
export * from "./digest-items";

/** Building digests and recording each one built. A row in `digests` is one digest that was, or was not, sent. */

export const DIGEST_TEST_JOB = "send-test-digest";

export type DigestRow = {
  id: string; /** Null once the digest has been deleted. */ digest_id: string | null; digest_name: string | null;
  kind: "daily" | "test"; day: string; status: string; recipient: string; subject: string | null; body: string | null;
  content: Pick<Digest, "sections" | "totals"> | null; period_start: Date | null; period_end: Date | null; note: string | null; created_at: Date; sent_at: Date | null;
};

/**
 * A digest covers the time since its previous one. The first covers one gap
 * between its days (24 hours when daily, a week when weekly), as does one that
 * follows a long break.
 */
export async function digestPeriod(db: Queryable, digest: DigestDefinition, now = new Date()): Promise<{ start: Date; end: Date }> {
  const previous = (await db.query<{ period_end: Date }>(
    "select period_end from digests where digest_id = $1 and kind = 'daily' and status in ('sent', 'skipped') and period_end is not null order by period_end desc limit 1",
    [digest.id],
  ))[0];
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 3600_000);
  // A day more than the longest gap, so a weekly digest that runs a little late still joins up with the last one.
  const recent = previous && previous.period_end > daysAgo(8) && previous.period_end < now;
  return { start: recent ? previous.period_end : daysAgo(digestGapDays(localDay(now, digest.timezone), digest.weekdays)), end: now };
}

/** Everything the digest reports, read from real rows for one account and period. A digest of chosen rules counts only those rules' emails and actions. */
export async function loadDigestData(db: Queryable, digest: DigestDefinition, start: Date, end: Date): Promise<DigestData> {
  const accountId = digest.accountId;
  const rules = digest.ruleScope === "chosen" ? digest.ruleIds : null;
  const range = [accountId, start, end, rules];
  const OF_RULES = "($4::text[] is null or coalesce(a.rule_id, d.rule_id) = any($4))";
  const RULE_NAME = "coalesce(a.rule_name, d.rule_name, 'Deleted rule')";
  const [counts] = await db.query(
    `select count(*)::int as processed, count(*) filter (where status = 'no_match')::int as no_match
     from decisions d where mail_account_id = $1 and created_at >= $2 and created_at < $3 and not (status = 'skipped' and rule_name is null)
       and ($4::text[] is null or exists (select 1 from decision_matches m where m.decision_id = d.id and m.rule_id = any($4)))`,
    range,
  );
  const applied = `from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'applied' and a.applied_at >= $2 and a.applied_at < $3 and ${OF_RULES}`;
  const byRule = await db.query(
    `select ${RULE_NAME} as rule_name, count(distinct d.id)::int as emails,
       (array_agg(d.subject order by a.applied_at desc, d.id))[1] as subject, (array_agg(d.from_email order by a.applied_at desc, d.id))[1] as from_email
     ${applied} group by 1`,
    range,
  );
  const byAction = await db.query(`select ${RULE_NAME} as rule_name, a.type, count(*)::int as n ${applied} group by 1, 2`, range);
  const [handled] = await db.query(`select count(distinct d.id)::int as n ${applied}`, range);
  const waiting = await db.query(
    `select d.from_email, d.subject, ${RULE_NAME} as rule_name, a.type, a.params->>'to' as "to"
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval' and ($2::text[] is null or coalesce(a.rule_id, d.rule_id) = any($2)) order by d.created_at, a.position`,
    [accountId, rules],
  );
  const failed = await db.query(
    `select d.from_email, d.subject, ${RULE_NAME} as rule_name, a.type, a.error
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3 and a.status in ('failed', 'unknown') and ${OF_RULES} order by d.created_at, a.position`,
    range,
  );
  // A job that gave up is not tied to a rule, so only a digest of all rules reports it.
  const [dead] = rules ? [{ n: 0 }] : await db.query(
    "select count(*)::int as n from jobs where payload->>'accountId' = $1 and status = 'dead' and finished_at >= $2 and finished_at < $3",
    [accountId, start, end],
  );
  const leads = await db.query(`select a.params->>'to' as "to", ${RULE_NAME} as rule_name ${applied} and a.type = 'send_lead_email' order by a.applied_at, a.id`, range);

  return {
    processed: counts.processed,
    noMatch: counts.no_match,
    handledEmails: handled.n,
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
  db: Queryable, definition: DigestDefinition, now = new Date(), fixed?: { day?: string },
): Promise<{ digest: Digest; period: { start: Date; end: Date }; items: DigestItem[] }> {
  const period = await digestPeriod(db, definition, now);
  const items = await itemsForDigest(db, definition, period.start, period.end);
  const data = await loadDigestData(db, definition, period.start, period.end);
  const digest = buildDigest({ ...data, items }, {
    title: definition.name, day: fixed?.day ?? localDay(now, definition.timezone), periodStart: period.start, periodEnd: period.end, timezone: definition.timezone, sections: definition.sections,
  });
  return { digest, period, items };
}

const DIGEST_COLUMNS = "id, digest_id, digest_name, kind, to_char(day, 'YYYY-MM-DD') as day, status, recipient, subject, body, content, period_start, period_end, note, created_at, sent_at";

/** Digests built, newest first: all of the account's, or one digest's. */
export async function listDigests(db: Queryable, accountId: string, limit = 30, digestId?: string): Promise<DigestRow[]> {
  return db.query<DigestRow>(`select ${DIGEST_COLUMNS} from digests where mail_account_id = $1 and ($3::text is null or digest_id = $3) order by created_at desc limit $2`, [accountId, limit, digestId ?? null]);
}

export async function getDigestRun(db: Queryable, accountId: string, runId: string): Promise<DigestRow | null> {
  return (await db.query<DigestRow>(`select ${DIGEST_COLUMNS} from digests where mail_account_id = $1 and id = $2`, [accountId, runId]))[0] ?? null;
}

/**
 * Claim the day, and the items, before sending. Returns the new row's id, or
 * null when this digest already ran for that day (in which case nothing may be
 * sent). A row left in "sending" by an interrupted run is marked unconfirmed,
 * never resent; its items go into the next digest.
 */
export async function reserveDailyDigest(
  db: Db, account: MailAccount, definition: Pick<DigestDefinition, "id" | "name">, day: string, digest: Digest, period: { start: Date; end: Date }, itemIds: string[] = [],
): Promise<string | null> {
  const id = `dig_${randomUUID()}`;
  return db.tx(async (tx) => {
    const rows = await tx.query(
      `insert into digests (id, mail_account_id, digest_id, digest_name, kind, day, status, recipient, subject, body, content, period_start, period_end)
       values ($1, $2, $3, $4, 'daily', $5, 'sending', $6, $7, $8, $9, $10, $11)
       on conflict (digest_id, day) where kind = 'daily' do nothing returning id`,
      [id, account.id, definition.id, definition.name, day, account.email, digest.subject, digest.text, JSON.stringify({ sections: digest.sections, totals: digest.totals }), period.start, period.end],
    );
    if (rows.length > 0) {
      await claimDigestItems(tx, id, itemIds);
      return id;
    }
    await tx.query(
      `update digests set status = 'unknown', note = 'Interrupted while sending. Not sent again, to avoid a duplicate.'
       where digest_id = $1 and kind = 'daily' and day = $2 and status = 'sending'`,
      [definition.id, day],
    );
    return null;
  });
}

export async function finishDigest(db: Db, id: string, result: { status: "sent" | "skipped" | "failed" | "unknown"; note?: string; providerMessageId?: string }): Promise<void> {
  await db.tx(async (tx) => {
    const [row] = await tx.query(
      `update digests set status = $2, note = $3, provider_message_id = $4, sent_at = case when $2 = 'sent' then now() else null end where id = $1 returning kind`,
      [id, result.status, result.note ?? null, result.providerMessageId ?? null],
    );
    if (row?.kind === "daily" && result.status === "sent") await closeDigestItems(tx, id);
  });
}

/** Queue a one-off copy of a digest to the account's own address ("Send one now"). */
export async function requestTestDigest(db: Db, account: MailAccount, definition: DigestDefinition, now = new Date()): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  return db.tx(async (tx) => {
    await tx.query("select id from mail_accounts where id = $1 for update", [account.id]);
    const busy = await tx.query("select 1 from digests where mail_account_id = $1 and kind = 'test' and status in ('queued', 'sending')", [account.id]);
    if (busy.length > 0) return { ok: false as const, reason: "A test digest is already on its way" };
    const id = `dig_${randomUUID()}`;
    await tx.query("insert into digests (id, mail_account_id, digest_id, digest_name, kind, day, status, recipient) values ($1, $2, $3, $4, 'test', $5, 'queued', $6)", [
      id, account.id, definition.id, definition.name, localDay(now, definition.timezone), account.email,
    ]);
    await tx.query("insert into jobs (type, key, payload, max_attempts) values ($1, $2, $3, 3)", [
      DIGEST_TEST_JOB, `digest-test:${account.id}:${id}`, JSON.stringify({ accountId: account.id, runId: id }),
    ]);
    return { ok: true as const, id };
  });
}

/**
 * Move a queued test digest to "sending". Returns false when it was already
 * attempted; an interrupted attempt is marked unconfirmed, never resent.
 */
export async function claimTestDigest(db: Queryable, accountId: string, runId: string, digest: Digest, period: { start: Date; end: Date }): Promise<boolean> {
  const rows = await db.query(
    `update digests set status = 'sending', subject = $3, body = $4, content = $5, period_start = $6, period_end = $7
     where id = $1 and mail_account_id = $2 and kind = 'test' and status = 'queued' returning id`,
    [runId, accountId, digest.subject, digest.text, JSON.stringify({ sections: digest.sections, totals: digest.totals }), period.start, period.end],
  );
  if (rows.length > 0) return true;
  await db.query(
    "update digests set status = 'unknown', note = 'Interrupted while sending. Not sent again, to avoid a duplicate.' where id = $1 and mail_account_id = $2 and status = 'sending'",
    [runId, accountId],
  );
  return false;
}
