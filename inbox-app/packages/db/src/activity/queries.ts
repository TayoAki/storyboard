import type { FilledField } from "@app/core";
import type { Queryable } from "../db";

/** Filters of the Activity screen. Every field is optional; an empty object lists everything. */
export type ActivityFilters = {
  /** A decision status: applied, awaiting_approval, scheduled, planned, failed, no_match, skipped. */
  status?: string;
  /** A rule id: emails that rule matched, alone or with others. Or "none" for emails no rule matched. */
  rule?: string;
  /** How it was decided: static, pattern, model, thread, or "none". */
  source?: string;
  /** Inclusive calendar days (YYYY-MM-DD) in the time zone `tz`. */
  from?: string;
  to?: string;
  /** IANA time zone for `from` / `to`. Defaults to UTC. */
  tz?: string;
  /** Only emails with at least one action that can still be undone. */
  undoable?: boolean;
  /** Matches part of the sender address or the subject, ignoring case. */
  q?: string;
};

export type ActivityAction = {
  id: string;
  position: number;
  type: string;
  tier: number;
  params: Record<string, string>;
  status: string;
  policy_reason: string;
  error: string | null;
  /** True when the action is applied and can still be undone. */
  undoable: boolean;
  /** The rule that asked for it. */
  rule_id: string | null;
  rule_name: string | null;
  delay_minutes: number;
  /** When a delayed action is due, or was. */
  run_at: string | null;
  /** The fields the AI filled in. */
  filled?: FilledField[] | null;
};

export type ActivityMatch = { rule_id: string | null; rule_name: string; source: string; reason: string; confidence: number | null; /** For source "thread": how the match it continues was made. */ origin?: string | null };

export type ActivityRow = {
  id: string;
  message_id: string;
  from_email: string;
  subject: string;
  rule_id: string | null;
  rule_name: string | null;
  source: string | null;
  reason: string;
  confidence: number | null;
  status: string;
  created_at: string;
  /** Opaque position of this row in the list; pass it back as `before` or `after`. */
  cursor: string;
  actions: ActivityAction[];
  /** Every rule that matched, in rule order. `rule_id` above is the first. */
  matches: ActivityMatch[];
};

export type ActivityPage = { rows: ActivityRow[]; nextCursor: string | null };

/** A cursor is the row's exact timestamp (microseconds kept) and id, so paging never skips or repeats rows. */
export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify([createdAt, id])).toString("base64url");
}

export function decodeCursor(cursor: string | undefined | null): { at: string; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || typeof parsed[0] !== "string" || typeof parsed[1] !== "string") return null;
    // Postgres' own text form of a timestamp, e.g. "2026-03-10 07:00:00.123456+00".
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:\d{2}){0,2}$/.test(parsed[0])) return null;
    return { at: parsed[0], id: parsed[1] };
  } catch {
    return null;
  }
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);
const isDay = (value: string | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** True for a time zone name this server understands. */
export function isTimeZone(tz: string | undefined): tz is string {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const UNDOABLE = "a.status = 'applied' and a.inverse is not null and a.undone_at is null";

/** The WHERE clause for a set of filters. Exported for the count query and for tests. */
export function activityWhere(accountId: string, filters: ActivityFilters): { sql: string; params: unknown[] } {
  const params: unknown[] = [accountId];
  const where = ["d.mail_account_id = $1"];
  const add = (value: unknown) => `$${params.push(value)}`;

  if (filters.status) where.push(`d.status = ${add(filters.status)}`);
  // Any of the rules that matched counts, not only the first. With a rule and a source together, that rule must have matched that way.
  if (filters.rule === "none") where.push("d.rule_id is null and d.rule_name is null");
  if (filters.source === "none") where.push("d.source is null");
  const match = [
    ...(filters.rule && filters.rule !== "none" ? [`m.rule_id = ${add(filters.rule)}`] : []),
    ...(filters.source && filters.source !== "none" ? [`m.source = ${add(filters.source)}`] : []),
  ];
  if (match.length) where.push(`exists (select 1 from decision_matches m where m.decision_id = d.id and ${match.join(" and ")})`);

  const tz = isTimeZone(filters.tz) ? filters.tz : "UTC";
  if (isDay(filters.from)) where.push(`d.created_at >= (${add(filters.from)}::date::timestamp at time zone ${add(tz)})`);
  if (isDay(filters.to)) where.push(`d.created_at < ((${add(filters.to)}::date + 1)::timestamp at time zone ${add(tz)})`);

  if (filters.undoable) where.push(`exists (select 1 from actions_log a where a.decision_id = d.id and ${UNDOABLE})`);
  const q = filters.q?.trim();
  if (q) {
    const pattern = add(`%${escapeLike(q)}%`);
    where.push(`(d.from_email ilike ${pattern} or d.subject ilike ${pattern})`);
  }
  return { sql: where.join(" and "), params };
}

const ROW_COLUMNS = `d.id, d.message_id, d.from_email, d.subject, d.rule_id, d.rule_name, d.source, d.reason, d.confidence, d.status,
  d.created_at, d.created_at::text as created_text,
  coalesce((
    select json_agg(json_build_object(
      'id', a.id, 'position', a.position, 'type', a.type, 'tier', a.tier, 'params', a.params, 'status', a.status,
      'policy_reason', a.policy_reason, 'error', a.error, 'undoable', (${UNDOABLE}),
      'rule_id', a.rule_id, 'rule_name', coalesce(a.rule_name, d.rule_name), 'delay_minutes', a.delay_minutes, 'run_at', a.run_at, 'filled', a.filled
    ) order by a.position)
    from actions_log a where a.decision_id = d.id
  ), '[]'::json) as actions,
  coalesce((
    select json_agg(json_build_object('rule_id', m.rule_id, 'rule_name', m.rule_name, 'source', m.source, 'reason', m.reason, 'confidence', m.confidence, 'origin', m.origin) order by m.position)
    from decision_matches m where m.decision_id = d.id
  ), '[]'::json) as matches`;

function toRow(row: any): ActivityRow {
  const { created_text, ...rest } = row;
  return {
    ...rest,
    confidence: row.confidence == null ? null : Number(row.confidence),
    created_at: new Date(row.created_at).toISOString(),
    actions: row.actions.map((action: ActivityAction) => ({ ...action, run_at: action.run_at && new Date(action.run_at).toISOString() })),
    cursor: encodeCursor(created_text, row.id),
  };
}

/**
 * One page of the Activity list, newest first. Pass the previous page's
 * `nextCursor` as `before` for the next page. Rows that arrive later sort
 * above the first page, so they never shift what an older cursor returns.
 */
export async function listActivity(
  db: Queryable,
  accountId: string,
  filters: ActivityFilters = {},
  page: { before?: string | null; limit?: number } = {},
): Promise<ActivityPage> {
  const limit = Math.min(Math.max(page.limit ?? 30, 1), 100);
  const { sql, params } = activityWhere(accountId, filters);
  const before = decodeCursor(page.before);
  let where = sql;
  if (before) {
    params.push(before.at, before.id);
    where += ` and (d.created_at, d.id) < ($${params.length - 1}::timestamptz, $${params.length})`;
  }
  params.push(limit + 1);
  const rows = await db.query(
    `select ${ROW_COLUMNS} from decisions d where ${where} order by d.created_at desc, d.id desc limit $${params.length}`,
    params,
  );
  const more = rows.length > limit;
  const kept = rows.slice(0, limit).map(toRow);
  return { rows: kept, nextCursor: more ? kept[kept.length - 1]!.cursor : null };
}

/**
 * Rows that arrived after `after` (the cursor of the newest row on screen),
 * newest first. It looks back a little past the cursor, because a row's
 * timestamp is taken when its transaction starts and it can become visible
 * slightly out of order; the caller drops ids it already has.
 */
export async function listActivitySince(
  db: Queryable,
  accountId: string,
  filters: ActivityFilters,
  after: string | null,
  limit = 100,
): Promise<ActivityRow[]> {
  const { sql, params } = activityWhere(accountId, filters);
  const cursor = decodeCursor(after);
  let where = sql;
  if (cursor) {
    params.push(cursor.at);
    where += ` and d.created_at > $${params.length}::timestamptz - interval '30 seconds'`;
  }
  params.push(Math.min(Math.max(limit, 1), 200));
  const rows = await db.query(
    `select ${ROW_COLUMNS} from decisions d where ${where} order by d.created_at desc, d.id desc limit $${params.length}`,
    params,
  );
  return rows.map(toRow);
}

/** The current state of rows already on screen, so their statuses stay live. Ids from other accounts are ignored. */
export async function getActivityRows(db: Queryable, accountId: string, ids: string[]): Promise<ActivityRow[]> {
  if (ids.length === 0) return [];
  const rows = await db.query(
    `select ${ROW_COLUMNS} from decisions d where d.mail_account_id = $1 and d.id = any($2) order by d.created_at desc, d.id desc`,
    [accountId, ids.slice(0, 500)],
  );
  return rows.map(toRow);
}

export async function countActivity(db: Queryable, accountId: string, filters: ActivityFilters = {}): Promise<number> {
  const { sql, params } = activityWhere(accountId, filters);
  return Number((await db.query(`select count(*)::int as n from decisions d where ${sql}`, params))[0].n);
}

/** Numbers for the page header and the navigation: what is waiting, what is in progress (not work set for later), what broke. */
export async function activityCounts(db: Queryable, accountId: string): Promise<{ review: number; failures: number; running: number }> {
  const [row] = await db.query(
    `select
       (select count(*)::int from actions_log a join decisions d on d.id = a.decision_id
         where d.mail_account_id = $1 and a.status = 'awaiting_approval') as review,
       (select count(*)::int from actions_log a join decisions d on d.id = a.decision_id
         where d.mail_account_id = $1 and a.status in ('failed', 'unknown')) as broken,
       (select count(*)::int from jobs j where j.status = 'dead' and ${JOB_OWNED}) as dead,
       (select count(*)::int from jobs j where j.status in ('queued', 'running') and not (j.status = 'queued' and j.attempts = 0 and j.run_at > now()) and ${JOB_OWNED}) as running`,
    [accountId],
  );
  return { review: row.review, failures: row.broken + row.dead, running: row.running };
}

/**
 * A job belongs to an account when its payload names the account, or names an
 * action of that account. Expects the job as `j` and the account id as $1.
 */
export const JOB_OWNED = `(j.payload->>'accountId' = $1 or exists (
  select 1 from actions_log oa join decisions od on od.id = oa.decision_id
  where oa.id = j.payload->>'actionId' and od.mail_account_id = $1))`;
