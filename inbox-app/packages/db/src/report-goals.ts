import { randomUUID } from "node:crypto";
import { formatDuration, isValidEmail, localDay, MIN_REPLIES_ONE, recentSpans, workClock, type DaySpan } from "@app/core";
import type { Db, Queryable } from "./db";
import { coverSpan, type ReportState } from "./report-range";
import { answersIn, waitingSince } from "./report-replies";
import { inboxDays } from "./report-volume";

/**
 * Goals. "Answer within a day, nine times out of ten" is judged on the answers
 * given in a week: each was in time or not. Conversations nobody answered are
 * not in that share, because the app cannot know which of them needed an
 * answer; those past the goal's time are counted beside it.
 */

export const MAX_GOALS = 20;
export type GoalInput =
  | { kind: "reply_within"; name: string; targetMinutes: number; targetPercent: number; workingHours: boolean; scope: "everyone" | "person" | "company"; scopeValue: string | null }
  | { kind: "inbox_below"; name: string; targetCount: number };
export type Goal = GoalInput & { id: string; createdAt: Date };

const toGoal = (row: any): Goal =>
  row.kind === "reply_within"
    ? { id: row.id, createdAt: row.created_at, kind: row.kind, name: row.name, targetMinutes: row.target_minutes, targetPercent: row.target_percent, workingHours: row.working_hours, scope: row.scope, scopeValue: row.scope_value }
    : { id: row.id, createdAt: row.created_at, kind: row.kind, name: row.name, targetCount: row.target_count };

export const listGoals = async (db: Queryable, accountId: string): Promise<Goal[]> => (await db.query("select * from report_goals where mail_account_id = $1 order by created_at, id", [accountId])).map(toGoal);
export async function getGoal(db: Queryable, accountId: string, id: string): Promise<Goal | null> {
  const [row] = await db.query("select * from report_goals where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toGoal(row) : null;
}

/** What is wrong with a goal in plain words, or the goal with its scope cleaned up. */
function check(input: GoalInput): { ok: true; goal: GoalInput } | { ok: false; error: string } {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name || name.length > 80) return { ok: false, error: "Give the goal a name of up to 80 characters." };
  if (input.kind === "inbox_below") return { ok: true, goal: { ...input, name } };
  if (input.scope === "everyone") return { ok: true, goal: { ...input, name, scopeValue: null } };
  const value = (input.scopeValue ?? "").trim().toLowerCase().replace(input.scope === "company" ? /^@/ : /^$/, "");
  if (input.scope === "person" && !isValidEmail(value)) return { ok: false, error: "Enter the person's email address." };
  if (input.scope === "company" && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) return { ok: false, error: "Enter the company's domain, such as acme.com." };
  return { ok: true, goal: { ...input, name, scopeValue: value } };
}
const columns = (goal: GoalInput) =>
  goal.kind === "reply_within" ? [goal.kind, goal.name, goal.targetMinutes, goal.targetPercent, goal.workingHours, goal.scope, goal.scopeValue, null] : [goal.kind, goal.name, null, null, false, "everyone", null, goal.targetCount];

export type GoalResult = { ok: true; id: string } | { ok: false; code: "invalid" | "too_many" | "not_found"; error: string };

export async function createGoal(db: Db, accountId: string, input: GoalInput): Promise<GoalResult> {
  const checked = check(input);
  if (!checked.ok) return { ok: false, code: "invalid", error: checked.error };
  return db.tx(async (tx) => {
    await tx.query("select 1 from mail_accounts where id = $1 for update", [accountId]);
    const [{ n }] = await tx.query("select count(*)::int as n from report_goals where mail_account_id = $1", [accountId]);
    if (n >= MAX_GOALS) return { ok: false as const, code: "too_many" as const, error: `You can have at most ${MAX_GOALS} goals.` };
    const id = `goal_${randomUUID()}`;
    await tx.query("insert into report_goals (id, mail_account_id, kind, name, target_minutes, target_percent, working_hours, scope, scope_value, target_count) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [id, accountId, ...columns(checked.goal)]);
    return { ok: true as const, id };
  });
}

/** The kind of a goal cannot change. */
export async function updateGoal(db: Queryable, accountId: string, id: string, input: GoalInput): Promise<GoalResult> {
  const checked = check(input);
  if (!checked.ok) return { ok: false, code: "invalid", error: checked.error };
  const rows = await db.query(
    `update report_goals set name = $4, target_minutes = $5, target_percent = $6, working_hours = $7, scope = $8, scope_value = $9, target_count = $10, updated_at = now()
     where mail_account_id = $1 and id = $2 and kind = $3 returning id`, [accountId, id, ...columns(checked.goal)]);
  return rows.length > 0 ? { ok: true, id } : { ok: false, code: "not_found", error: "This goal no longer exists." };
}
export const deleteGoal = async (db: Queryable, accountId: string, id: string): Promise<boolean> => (await db.query("delete from report_goals where mail_account_id = $1 and id = $2 returning id", [accountId, id])).length > 0;

const targetText = (minutes: number, working: boolean) => (!working && minutes % 1440 === 0 ? (minutes === 1440 ? "a day" : `${minutes / 1440} days`) : formatDuration(minutes * 60, working));
export function describeGoal(goal: GoalInput): string {
  if (goal.kind === "inbox_below") return `Keep the inbox at ${goal.targetCount} conversation${goal.targetCount === 1 ? "" : "s"} or fewer`;
  const who = goal.scope === "everyone" ? "" : goal.scope === "person" ? ` to ${goal.scopeValue}` : ` to people at ${goal.scopeValue}`;
  return `Answer${who} within ${targetText(goal.targetMinutes, goal.workingHours)}${goal.workingHours ? " of working time" : ""}, ${goal.targetPercent}% of the time`;
}

export type GoalWeek = DaySpan & {
  finished: boolean;
  /** reply_within: answers judged and how many were in time. inbox_below: days measured and how many were at or under the target. */
  judged: number; met: number;
  percent: number | null;
  /** null: not enough to say. */
  reached: boolean | null;
};
export type GoalProgress = {
  goal: Goal;
  weeks: GoalWeek[];
  /** The week now running. */
  current: GoalWeek;
  /** reply_within: conversations of the last 90 days still unanswered and past the goal's time. */
  overdue: number;
  /** inbox_below: the latest measurement. */
  latest: { day: string; conversations: number; capped: boolean } | null;
};

/** How a goal has gone, week by week. A week needs at least 5 answers, or 4 measured days, before it counts as reached or missed. */
export async function goalProgress(db: Queryable, accountId: string, state: ReportState, goal: Goal, now = new Date(), count = 12): Promise<GoalProgress> {
  const spans = recentSpans("week", count, state.timezone, now);
  const whole = { from: spans[0]!.from, to: localDay(now, state.timezone) };
  const range = coverSpan(accountId, state, whole, now);
  if (goal.kind === "inbox_below") {
    const days = await inboxDays(db, accountId, whole);
    const weeks = spans.map((span) => {
      const mine = days.filter((day) => day.day >= span.from && day.day <= span.to);
      return week(span, mine.length, mine.filter((day) => !day.capped && day.conversations <= goal.targetCount).length, 100, 4);
    });
    const latest = days.at(-1);
    return { goal, weeks, current: weeks.at(-1)!, overdue: 0, latest: latest ? { day: latest.day, conversations: latest.conversations, capped: latest.capped } : null };
  }
  const filter = goal.scope === "person" ? { person: goal.scopeValue! } : goal.scope === "company" ? { domain: goal.scopeValue! } : {};
  const answers = await answersIn(db, range, "you", state, filter, goal.workingHours);
  const limit = goal.targetMinutes * 60;
  const weeks = spans.map((span) => {
    const mine = answers.filter((answer) => answer.day >= span.from && answer.day <= span.to);
    return week(span, mine.length, mine.filter((answer) => answer.took <= limit).length, goal.targetPercent, MIN_REPLIES_ONE);
  });
  return { goal, weeks, current: weeks.at(-1)!, overdue: await overdue(db, accountId, state, goal, now), latest: null };
}

const week = (span: DaySpan & { finished: boolean }, judged: number, met: number, target: number, least: number): GoalWeek => {
  const percent = judged > 0 ? (met / judged) * 100 : null;
  return { ...span, judged, met, percent, reached: judged >= least ? percent! >= target : null };
};

async function overdue(db: Queryable, accountId: string, state: ReportState, goal: Extract<Goal, { kind: "reply_within" }>, now: Date): Promise<number> {
  const since = await waitingSince(db, accountId, "you", now, goal.scope === "person" ? { person: goal.scopeValue! } : goal.scope === "company" ? { domain: goal.scopeValue! } : {});
  const clock = goal.workingHours && since.length > 0 ? workClock(state.hours, since[0]!, now) : (from: Date | number, to: Date | number) => (Number(to) - Number(from)) / 1000;
  return since.filter((at) => clock(at, now) > goal.targetMinutes * 60).length;
}
