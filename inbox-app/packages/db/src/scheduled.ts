import { cancelScheduledAction, rescheduleAction } from "./commands";
import { decodeCursor, encodeCursor } from "./activity/queries";
import { recordActionEvent } from "./activity/commands";
import type { DetailEvent } from "./activity/detail";
import type { Db, Queryable } from "./db";

/** Delayed actions: what is waiting, what became of the rest, and changing many at once. The worker runs them; see apps/worker/src/execute.ts. */

export type ScheduledAction = {
  id: string;
  decisionId: string;
  type: string;
  tier: number;
  params: Record<string, string>;
  status: string;
  /** Why it is in this state: policy's reason, or why it was cancelled. */
  reason: string;
  error: string | null;
  /** When it is due, or was. ISO 8601. */
  runAt: string;
  /** The delay the rule asked for. */
  delayMinutes: number;
  cancelIf: string[];
  /** The rule that asked for it. `ruleId` is null when the rule has been deleted. */
  ruleId: string | null;
  ruleName: string | null;
  /** True when a person had to approve it first. */
  asked: boolean;
  fromEmail: string;
  subject: string;
  receivedAt: string;
  /** When it ran or was cancelled. Null while it waits, and when that moment was not recorded. */
  endedAt: string | null;
  undoable: boolean;
};

const iso = (value: unknown): string | null => (value == null ? null : new Date(value as string).toISOString());
/** The user's own cancelling is on record as an event; a "cancel if" condition is checked when the action is due. */
const ENDED_AT = `case when a.status in ('scheduled', 'pending', 'executing') then null
  else coalesce(a.applied_at, (select max(e.created_at) from action_events e where e.action_id = a.id and e.kind = 'schedule_cancelled'), a.run_at) end`;
const COLUMNS = `a.id, a.decision_id, a.type, a.tier, a.params, a.status, a.policy_reason, a.error, a.run_at, a.run_at::text as run_text, a.delay_minutes, a.cancel_if,
  a.rule_id, coalesce(a.rule_name, d.rule_name) as rule_name, a.asked, d.from_email, d.subject, d.created_at, (${ENDED_AT}) as ended_at, (${ENDED_AT})::text as ended_text,
  (a.status = 'applied' and a.inverse is not null and a.undone_at is null) as undoable`;
const FROM = "from actions_log a join decisions d on d.id = a.decision_id";

const toScheduled = (row: any): ScheduledAction => ({
  id: row.id, decisionId: row.decision_id, type: row.type, tier: row.tier, params: row.params ?? {}, status: row.status, reason: row.policy_reason, error: row.error,
  runAt: iso(row.run_at)!, delayMinutes: row.delay_minutes, cancelIf: row.cancel_if, ruleId: row.rule_id, ruleName: row.rule_name, asked: row.asked,
  fromEmail: row.from_email, subject: row.subject, receivedAt: iso(row.created_at)!, endedAt: iso(row.ended_at), undoable: row.undoable,
});

export type ScheduledPage = { items: ScheduledAction[]; nextCursor: string | null };
const pageOf = (rows: any[], limit: number, text: "run_text" | "ended_text"): ScheduledPage => {
  const kept = rows.slice(0, limit);
  const last = kept.at(-1);
  return { items: kept.map(toScheduled), nextCursor: rows.length > limit && last ? encodeCursor(last[text], last.id) : null };
};

/** Actions waiting for their time, soonest first. */
export async function listScheduled(db: Queryable, accountId: string, page: { limit?: number; cursor?: string | null } = {}): Promise<ScheduledPage> {
  const limit = page.limit ?? 500;
  const after = decodeCursor(page.cursor);
  const rows = await db.query(
    `select ${COLUMNS} ${FROM} where d.mail_account_id = $1 and a.status = 'scheduled' and ($2::timestamptz is null or (a.run_at, a.id) > ($2::timestamptz, $3)) order by a.run_at, a.id limit $4`,
    [accountId, after?.at ?? null, after?.id ?? null, limit + 1],
  );
  return pageOf(rows, limit, "run_text");
}

export const HISTORY_OUTCOMES = { ran: ["applied", "undone"], cancelled: ["cancelled"], failed: ["failed", "unknown"] } as const;
export type HistoryOutcome = keyof typeof HISTORY_OUTCOMES;

/** Delayed actions that are over: they ran, were cancelled, or failed. Latest first. */
export async function listScheduledHistory(db: Queryable, accountId: string, page: { outcome?: HistoryOutcome; limit?: number; cursor?: string | null } = {}): Promise<ScheduledPage> {
  const limit = page.limit ?? 50;
  const before = decodeCursor(page.cursor);
  const statuses = page.outcome ? HISTORY_OUTCOMES[page.outcome] : Object.values(HISTORY_OUTCOMES).flat();
  const rows = await db.query(
    `select * from (select ${COLUMNS} ${FROM} where d.mail_account_id = $1 and a.run_at is not null and a.status = any($2)) h
     where $3::timestamptz is null or (h.ended_at, h.id) < ($3::timestamptz, $4) order by h.ended_at desc, h.id desc limit $5`,
    [accountId, statuses, before?.at ?? null, before?.id ?? null, limit + 1],
  );
  return pageOf(rows, limit, "ended_text");
}

/** Every delayed action due in a span of time, whatever became of it: the calendar. */
export async function listScheduledBetween(db: Queryable, accountId: string, from: Date, to: Date, limit = 2000): Promise<ScheduledAction[]> {
  const rows = await db.query(`select ${COLUMNS} ${FROM} where d.mail_account_id = $1 and a.run_at >= $2 and a.run_at < $3 order by a.run_at, a.id limit $4`, [accountId, from, to, limit]);
  return rows.map(toScheduled);
}

/** One delayed action with what was done to it. Null when it is not the account's or never had a delay. */
export async function getScheduledAction(db: Queryable, accountId: string, id: string): Promise<{ action: ScheduledAction; events: DetailEvent[] } | null> {
  const [row] = await db.query(`select ${COLUMNS} ${FROM} where d.mail_account_id = $1 and a.id = $2 and a.run_at is not null`, [accountId, id]);
  if (!row) return null;
  const events = await db.query("select id, action_id, kind, actor, detail, created_at from action_events where action_id = $1 order by created_at, id", [id]);
  return { action: toScheduled(row), events: events.map((event) => ({ ...event, id: String(event.id), created_at: iso(event.created_at)! })) };
}

// ---- Changing them ----------------------------------------------------------

/** A new time may be at most this far ahead: the longest delay a rule can set. */
export const MAX_RESCHEDULE_DAYS = 90;

export type ScheduleChange = { id: string; change: "cancel" } | { id: string; change: "run_now" } | { id: string; change: "reschedule"; runAt: Date };
export type ScheduleResult = {
  id: string;
  ok: boolean;
  /** cancelled | running | rescheduled | already_cancelled | already_running | unchanged | not_found | not_scheduled | bad_time | error */
  outcome: string;
  runAt?: string;
  /** Plain words when ok is false. */
  message?: string;
};
/** Who asked, when it was not the account owner in the app. */
export type ScheduleActor = { name: string; apiKeyId: string };

const ENDED: Record<string, string> = {
  cancelled: "This was already cancelled. It will not run.",
  pending: "This is already running.",
  executing: "This is already running.",
  applied: "This has already run.",
  undone: "This ran and was undone.",
  failed: "This already ran and failed. See Failures.",
  unknown: "This already ran, but it is not certain that it finished. See Failures.",
  awaiting_approval: "This is waiting for your approval, so it has no time yet.",
};

/**
 * Cancel, run now or move many delayed actions. Each succeeds or fails on its
 * own and has its own result; an id that is not the account's is reported as
 * not found and nothing is done for it. Sending the same request twice is
 * safe: the second time reports success without doing or recording anything.
 *
 * Each change and its event in the timeline are one transaction that holds the
 * action's row, so a change and the worker picking the action up cannot both win.
 */
export async function changeScheduled(db: Db, accountId: string, changes: ScheduleChange[], by?: ScheduleActor): Promise<ScheduleResult[]> {
  const results: ScheduleResult[] = [];
  const seen = new Set<string>();
  for (const change of changes) {
    if (seen.has(change.id)) continue;
    seen.add(change.id);
    try {
      results.push(await db.tx((tx) => changeOne(tx, accountId, change, by)));
    } catch (error) {
      console.error("[scheduled] change failed", change.id, error);
      results.push({ id: change.id, ok: false, outcome: "error", message: "Something went wrong. Nothing was changed; try again." });
    }
  }
  return results;
}

/** Lets a command that opens its own transaction run inside this one. */
const within = (tx: Queryable): Db => ({ query: tx.query, tx: (fn) => fn(tx), close: async () => {} });

async function changeOne(tx: Queryable, accountId: string, change: ScheduleChange, by?: ScheduleActor): Promise<ScheduleResult> {
  const { id } = change;
  const [action] = await tx.query<{ decision_id: string; status: string; run_at: Date | null; owner: string }>(
    `select a.decision_id, a.status, a.run_at, m.email as owner ${FROM} join mail_accounts m on m.id = d.mail_account_id where a.id = $1 and d.mail_account_id = $2 for update of a`,
    [id, accountId],
  );
  if (!action) return { id, ok: false, outcome: "not_found", message: "This item was not found." };
  if (action.status !== "scheduled" || !action.run_at) {
    if (change.change === "cancel" && action.status === "cancelled") return { id, ok: true, outcome: "already_cancelled" };
    if (change.change === "run_now" && action.run_at && ["pending", "executing", "applied"].includes(action.status)) return { id, ok: true, outcome: "already_running" };
    return { id, ok: false, outcome: "not_scheduled", message: ENDED[action.status] ?? "This is not waiting to run." };
  }

  const event = (kind: string, detail: Record<string, unknown> = {}) =>
    recordActionEvent(tx, {
      accountId, decisionId: action.decision_id, actionId: id, kind, actor: by?.name ?? action.owner, apiKeyId: by?.apiKeyId,
      detail: { from: action.run_at!.toISOString(), ...detail, ...(by ? { via: "api", apiKeyId: by.apiKeyId } : {}) },
    });

  if (change.change === "cancel") {
    await cancelScheduledAction(within(tx), id);
    await event("schedule_cancelled");
    return { id, ok: true, outcome: "cancelled" };
  }
  if (change.change === "run_now") {
    // Already due with its job waiting: the worker is about to take it.
    const due = action.run_at.getTime() <= Date.now() && (await tx.query("select 1 from jobs where payload->>'actionId' = $1 and type = 'run-scheduled-action' and status in ('queued', 'running') and run_at <= now()", [id])).length > 0;
    if (due) return { id, ok: true, outcome: "already_running" };
    const now = new Date();
    await rescheduleAction(within(tx), id, now);
    await event("run_now_requested");
    return { id, ok: true, outcome: "running", runAt: now.toISOString() };
  }
  const { runAt } = change;
  if (runAt.getTime() === action.run_at.getTime()) return { id, ok: true, outcome: "unchanged", runAt: runAt.toISOString() };
  if (!(runAt.getTime() > Date.now())) return { id, ok: false, outcome: "bad_time", message: "Choose a time in the future, or run it now." };
  if (runAt.getTime() > Date.now() + MAX_RESCHEDULE_DAYS * 86_400_000) return { id, ok: false, outcome: "bad_time", message: `Choose a time within the next ${MAX_RESCHEDULE_DAYS} days.` };
  await rescheduleAction(within(tx), id, runAt);
  await event("rescheduled", { to: runAt.toISOString() });
  return { id, ok: true, outcome: "rescheduled", runAt: runAt.toISOString() };
}
