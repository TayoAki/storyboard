import { addDays, isValidTimeZone, localDay, zonedTimeToUtc } from "@app/core";
import type { Queryable } from "./db";

/** A span of whole local days ending today, for one account. */
export type InsightRange = { accountId: string; timezone: string; days: string[]; start: Date; end: Date };

export const INSIGHT_PERIODS = [7, 30, 90] as const;

export function insightRange(accountId: string, days: number, timezone: string, now = new Date()): InsightRange {
  const zone = isValidTimeZone(timezone) ? timezone : "UTC";
  const today = localDay(now, zone);
  const list = Array.from({ length: days }, (_, index) => addDays(today, index - (days - 1)));
  return { accountId, timezone: zone, days: list, start: zonedTimeToUtc(list[0]!, "00:00", zone), end: now };
}

const params = (range: InsightRange) => [range.accountId, range.start, range.end, range.timezone];
/** Incoming mail only: the owner's own sent mail is recorded as skipped with no rule. */
const INCOMING = "not (d.status = 'skipped' and d.rule_id is null)";
/** An action that had to ask, whatever became of it: the flag is set when policy says "ask" and never cleared. */
const ASKED = "a.asked";

function fillDays<T extends { day: string }>(range: InsightRange, rows: T[], blank: Omit<T, "day">): T[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return range.days.map((day) => byDay.get(day) ?? ({ day, ...blank } as T));
}

export type EmailDay = {
  day: string;
  total: number;
  /** Handled without asking. */
  auto: number;
  /** At least one action needed approval. */
  approval: number;
  noMatch: number;
  failed: number;
  /** Matched but nothing to do, or still in progress. */
  other: number;
  /** How the decision was made. */
  byCondition: number;
  byPattern: number;
  byModel: number;
  /** A rule carried on from an earlier email of the same conversation. */
  byConversation: number;
  /** No rule matched and no model was asked. */
  noDecision: number;
};

/** Incoming emails per day: what became of them and how each decision was made. One scan of the period. */
export async function emailsPerDay(db: Queryable, range: InsightRange): Promise<EmailDay[]> {
  const rows = await db.query<EmailDay>(
    `select day,
       count(*)::int as total,
       count(*) filter (where outcome = 'auto')::int as auto,
       count(*) filter (where outcome = 'approval')::int as approval,
       count(*) filter (where outcome = 'no_match')::int as "noMatch",
       count(*) filter (where outcome = 'failed')::int as failed,
       count(*) filter (where outcome = 'other')::int as other,
       count(*) filter (where method = 'static')::int as "byCondition",
       count(*) filter (where method = 'pattern')::int as "byPattern",
       count(*) filter (where method = 'model')::int as "byModel",
       count(*) filter (where method = 'thread')::int as "byConversation",
       count(*) filter (where method = 'none')::int as "noDecision"
     from (
       select to_char(d.created_at at time zone $4, 'YYYY-MM-DD') as day,
         case
           when d.status = 'no_match' then 'no_match'
           when exists (select 1 from actions_log a where a.decision_id = d.id and ${ASKED}) then 'approval'
           when d.status = 'applied' then 'auto'
           when d.status = 'failed' then 'failed'
           else 'other'
         end as outcome,
         case
           when d.source in ('static', 'pattern', 'model', 'thread') then d.source
           when d.model is not null then 'model'
           else 'none'
         end as method
       from decisions d
       where d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3 and ${INCOMING}
     ) classified
     group by day`,
    params(range),
  );
  return fillDays(range, rows, { total: 0, auto: 0, approval: 0, noMatch: 0, failed: 0, other: 0, byCondition: 0, byPattern: 0, byModel: 0, byConversation: 0, noDecision: 0 });
}

export type InsightRuleStats = {
  key: string;
  ruleName: string;
  /** False when the rule has since been deleted. */
  exists: boolean;
  matches: number;
  actionsRun: number;
  neededApproval: number;
  waiting: number;
  rejected: number;
  undone: number;
  failed: number;
  /** Undone ÷ actions run. Null when nothing ran. */
  undoRate: number | null;
  /** Rejected ÷ approval requests already answered. Null when none were answered. */
  rejectRate: number | null;
};

const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Per rule, for emails received in the period. */
export async function insightRuleStats(db: Queryable, range: InsightRange): Promise<InsightRuleStats[]> {
  const rows = await db.query(
    // An email several rules matched counts for each, with only that rule's own actions.
    `select coalesce(r.rule_id, 'deleted:' || r.rule_name) as key,
       (array_agg(r.rule_name order by d.created_at desc))[1] as "ruleName",
       bool_or(r.rule_id is not null) as exists,
       count(distinct d.id)::int as matches,
       count(a.id) filter (where a.status in ('applied', 'undone'))::int as "actionsRun",
       count(a.id) filter (where ${ASKED})::int as "neededApproval",
       count(a.id) filter (where a.status = 'awaiting_approval')::int as waiting,
       count(a.id) filter (where a.status = 'rejected')::int as rejected,
       count(a.id) filter (where a.status = 'undone')::int as undone,
       count(a.id) filter (where a.status in ('failed', 'unknown'))::int as failed
     from decision_matches r join decisions d on d.id = r.decision_id
       left join actions_log a on a.decision_id = d.id and coalesce(a.rule_name, r.rule_name) = r.rule_name
     where d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3
     group by 1
     order by matches desc, "ruleName"`,
    params(range).slice(0, 3),
  );
  return rows.map((row) => ({ ...row, undoRate: rate(row.undone, row.actionsRun), rejectRate: rate(row.rejected, row.neededApproval - row.waiting) }));
}

export type ActionTypeStats = { type: string; run: number; undone: number; neededApproval: number; failed: number };

/** Actions by type, for emails received in the period. */
export async function actionsByType(db: Queryable, range: InsightRange): Promise<ActionTypeStats[]> {
  return db.query<ActionTypeStats>(
    `select a.type,
       count(*) filter (where a.status in ('applied', 'undone'))::int as run,
       count(*) filter (where a.status = 'undone')::int as undone,
       count(*) filter (where ${ASKED})::int as "neededApproval",
       count(*) filter (where a.status in ('failed', 'unknown'))::int as failed
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and d.created_at >= $2 and d.created_at < $3
     group by a.type order by run desc, a.type`,
    params(range).slice(0, 3),
  );
}

export type LeadEmails = {
  perDay: { day: string; sent: number }[];
  total: number;
  /** Each lead rule and its cap. The cap applies to all lead emails of the account in a day. */
  caps: { ruleName: string; enabled: boolean; dailyCap: number }[];
  /** The time zone the cap's day is counted in (the database's). */
  capTimezone: string;
};

/** Lead emails actually sent, by the day they went out. */
export async function leadEmails(db: Queryable, range: InsightRange): Promise<LeadEmails> {
  const rows = await db.query<{ day: string; sent: number }>(
    `select to_char(a.applied_at at time zone $4, 'YYYY-MM-DD') as day, count(*)::int as sent
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.type = 'send_lead_email' and a.status = 'applied' and a.applied_at >= $2 and a.applied_at < $3
     group by 1`,
    params(range),
  );
  const caps = await db.query(
    `select name as "ruleName", enabled, coalesce((lead_source->>'dailyCap')::int, 0) as "dailyCap"
     from rules where mail_account_id = $1 and kind = 'lead_source' order by position, name`,
    [range.accountId],
  );
  const [zone] = await db.query<{ zone: string }>("select current_setting('TimeZone') as zone");
  const perDay = fillDays(range, rows, { sent: 0 });
  return { perDay, total: perDay.reduce((sum, day) => sum + day.sent, 0), caps, capTimezone: zone!.zone };
}

export type Reliability = {
  /** Pushes stored in the period. */
  eventsReceived: number;
  /** Of those, pushes whose email now has a decision (matched exactly on the email's id). */
  eventsProcessed: number;
  /** Pushes whose email has no decision yet: still queued, or its job failed. */
  eventsNotProcessed: number;
  /** Pushes stored without an email id (before ids were recorded), which cannot be matched. */
  eventsUntracked: number;
  /** Message jobs created in the period, by where they are now. */
  messages: { total: number; done: number; waiting: number; dead: number; retried: number; extraAttempts: number };
  /** Now, across every kind of job for this account. */
  backlog: number;
  oldestWaitingSince: Date | null;
  deadNow: number;
};

/** Jobs that belong to the account: by payload.accountId, or through the action they act on. */
const ACCOUNT_JOB = `(j.payload->>'accountId' = $1 or (j.payload ? 'actionId' and exists (
  select 1 from actions_log a join decisions d on d.id = a.decision_id where a.id = j.payload->>'actionId' and d.mail_account_id = $1)))`;

export async function reliability(db: Queryable, range: InsightRange): Promise<Reliability> {
  const [events] = await db.query(
    `select count(*)::int as n,
       count(*) filter (where e.message_id is not null and d.id is not null)::int as processed,
       count(*) filter (where e.message_id is not null and d.id is null)::int as not_processed,
       count(*) filter (where e.message_id is null)::int as untracked
     from inbound_events e
     left join decisions d on d.mail_account_id = e.mail_account_id and d.message_id = e.message_id
     where e.mail_account_id = $1 and e.received_at >= $2 and e.received_at < $3`,
    params(range).slice(0, 3),
  );
  const [messages] = await db.query(
    `select count(*)::int as total,
       count(*) filter (where status = 'done')::int as done,
       count(*) filter (where status in ('queued', 'running'))::int as waiting,
       count(*) filter (where status = 'dead')::int as dead,
       count(*) filter (where attempts > 1)::int as retried,
       coalesce(sum(greatest(attempts - 1, 0)), 0)::int as "extraAttempts"
     from jobs j
     where j.payload->>'accountId' = $1 and j.type = 'process-message' and j.created_at >= $2 and j.created_at < $3`,
    params(range).slice(0, 3),
  );
  // Waiting work, not counting jobs scheduled for later that have not been tried yet (such as tomorrow's digest).
  const [now] = await db.query(
    `select count(*) filter (where j.status in ('queued', 'running') and not (j.attempts = 0 and j.run_at > now()))::int as backlog,
       min(j.created_at) filter (where j.status in ('queued', 'running') and not (j.attempts = 0 and j.run_at > now())) as oldest,
       count(*) filter (where j.status = 'dead')::int as dead
     from jobs j where j.status in ('queued', 'running', 'dead') and ${ACCOUNT_JOB}`,
    [range.accountId],
  );
  return { eventsReceived: events.n, eventsProcessed: events.processed, eventsNotProcessed: events.not_processed, eventsUntracked: events.untracked, messages, backlog: now.backlog, oldestWaitingSince: now.oldest, deadNow: now.dead };
}
