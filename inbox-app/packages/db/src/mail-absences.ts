import { randomUUID } from "node:crypto";
import { addDays, localDay, VACATION_LIMITS, zonedTimeToUtc, type VacationAudience } from "@app/core";
import { actorProblem, currentActor } from "./actor";
import type { Db, Queryable } from "./db";
import { memberMay } from "./mailboxes";
import { enqueue } from "./queue";
import { getAccountSettings } from "./settings";

/**
 * Vacation replies: one absence at a time, one reply per person per absence.
 *
 * A reply is recorded as an action on the email it answers (`actions_log`,
 * tier 2), so it shows in Activity, runs through the same at-most-once send
 * as a rule's reply, and shows under Failures when it did not go out.
 */
export const ABSENCE_RULE_NAME = "Vacation reply";

export type Absence = {
  id: string; name: string; startsAt: Date; endsAt: Date | null; body: string; audience: VacationAudience; dailyCap: number; createdAt: Date; stoppedAt: Date | null;
  state: "planned" | "on" | "ended"; replies: number; skipped: number;
};
const toAbsence = (row: any, now = new Date()): Absence => ({
  id: row.id, name: row.name, startsAt: row.starts_at, endsAt: row.ends_at, body: row.body, audience: row.audience, dailyCap: row.daily_cap, createdAt: row.created_at, stoppedAt: row.stopped_at,
  state: row.stopped_at || (row.ends_at && row.ends_at <= now) ? "ended" : row.starts_at > now ? "planned" : "on", replies: row.replies ?? 0, skipped: row.skipped ?? 0,
});
const SELECT = `select a.*, (select count(*)::int from mail_absence_replies r where r.absence_id = a.id) as replies, (select count(*)::int from mail_absence_skips k where k.absence_id = a.id) as skipped from mail_absences a`;
const LIVE = "a.stopped_at is null and (a.ends_at is null or a.ends_at > now())";

export async function listAbsences(db: Queryable, accountId: string): Promise<Absence[]> {
  return (await db.query(`${SELECT} where a.mail_account_id = $1 order by a.starts_at desc, a.id limit 100`, [accountId])).map((row) => toAbsence(row));
}
export async function getAbsence(db: Queryable, accountId: string, id: string): Promise<Absence | null> {
  const [row] = await db.query(`${SELECT} where a.mail_account_id = $1 and a.id = $2`, [accountId, id]);
  return row ? toAbsence(row) : null;
}
/** The absence that is on right now, if any. */
export async function currentAbsence(db: Queryable, accountId: string): Promise<Absence | null> {
  const [row] = await db.query(`${SELECT} where a.mail_account_id = $1 and ${LIVE} and a.starts_at <= now() order by a.starts_at desc limit 1`, [accountId]);
  return row ? toAbsence(row) : null;
}

/** False when the person who set this absence up may no longer send from the mailbox. One the app made itself names nobody. */
export async function absenceStillAllowed(db: Queryable, accountId: string, id: string): Promise<boolean> {
  const [row] = await db.query<{ set_by: string | null }>("select set_by from mail_absences where id = $1 and mail_account_id = $2", [id, accountId]);
  return !row?.set_by || memberMay(db, row.set_by, accountId, "send");
}

/** Days as "YYYY-MM-DD" in the account's time zone; both count. No first day: from now. No last day: until it is turned off. */
export type AbsenceInput = { name: string; firstDay: string | null; lastDay: string | null; body: string; audience: VacationAudience; dailyCap: number };
export type AbsenceResult = { ok: true; id: string } | { ok: false; error: string; field?: keyof AbsenceInput };

/** Null: there is no such absence in this mailbox. One that has ended keeps what it said and cannot be changed. */
export async function saveAbsence(db: Db, accountId: string, input: AbsenceInput, id?: string, now = new Date()): Promise<AbsenceResult | null> {
  const refused = actorProblem(accountId, "send");
  if (refused) return { ok: false, error: refused };
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  const name = input.name.trim() || "Away";
  const { timezone } = await getAccountSettings(db, accountId);
  const today = localDay(now, timezone);
  if (name.length > VACATION_LIMITS.name) return { ok: false, field: "name", error: `Use a name of at most ${VACATION_LIMITS.name} characters.` };
  if (!body || body.length > VACATION_LIMITS.body) return { ok: false, field: "body", error: `Write the reply, up to ${VACATION_LIMITS.body} characters.` };
  if (!Number.isInteger(input.dailyCap) || input.dailyCap < VACATION_LIMITS.capMin || input.dailyCap > VACATION_LIMITS.capMax) return { ok: false, field: "dailyCap", error: `Choose from ${VACATION_LIMITS.capMin} to ${VACATION_LIMITS.capMax} replies a day.` };
  if (input.lastDay && input.lastDay < (input.firstDay ?? today)) return { ok: false, field: "lastDay", error: "The last day is before the first." };
  if (input.lastDay && input.lastDay < today) return { ok: false, field: "lastDay", error: "The last day has passed already." };
  if ([input.firstDay, input.lastDay].some((day) => day && day > addDays(today, VACATION_LIMITS.days))) return { ok: false, field: "firstDay", error: "Choose days within the next year." };
  const endsAt = input.lastDay ? zonedTimeToUtc(addDays(input.lastDay, 1), "00:00", timezone) : null;
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`absences:${accountId}`]);
    const before = id ? await getAbsence(tx, accountId, id) : null;
    if (id && !before) return null;
    if (before?.state === "ended") return { ok: false as const, error: "This absence is over. Make a new one." };
    // Never from a moment that has passed: mail that arrived before the reply was switched on gets none. One that is on keeps its start.
    const chosen = input.firstDay ? zonedTimeToUtc(input.firstDay, "00:00", timezone) : now;
    const startsAt = before?.state === "on" ? before.startsAt : chosen < now ? now : chosen;
    const [other] = await tx.query(
      `select a.name from mail_absences a where a.mail_account_id = $1 and a.id <> $2 and ${LIVE} and a.starts_at < coalesce($4::timestamptz, 'infinity') and coalesce(a.ends_at, 'infinity') > $3 limit 1`,
      [accountId, id ?? "", startsAt, endsAt],
    );
    if (other) return { ok: false as const, field: "firstDay" as const, error: `“${other.name}” covers some of these days already. Change or turn that one off first.` };
    const made = id ?? `abs_${randomUUID()}`;
    await tx.query(
      `insert into mail_absences (id, mail_account_id, name, starts_at, ends_at, body, audience, daily_cap, set_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (id) do update set name = excluded.name, starts_at = excluded.starts_at, ends_at = excluded.ends_at, body = excluded.body, audience = excluded.audience, daily_cap = excluded.daily_cap, set_by = coalesce(excluded.set_by, mail_absences.set_by)`,
      [made, accountId, name, startsAt, endsAt, body, input.audience, input.dailyCap, currentActor()?.userId ?? null],
    );
    return { ok: true as const, id: made };
  });
}

const PENDING = "id in (select r.action_id from mail_absence_replies r where r.absence_id = $1) and status = 'pending'";
/** Turn it off now. Replies that have not started going out are stopped as well. One that never began is removed. */
export async function stopAbsence(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.tx(async (tx) => {
    const absence = await getAbsence(tx, accountId, id);
    if (!absence || absence.state === "ended") return false;
    if (absence.state === "planned") await tx.query("delete from mail_absences where id = $1", [id]);
    else {
      await tx.query("update mail_absences set stopped_at = now() where id = $1", [id]);
      await tx.query(`update actions_log set status = 'cancelled', policy_reason = 'You turned the vacation reply off' where ${PENDING}`, [id]);
    }
    return true;
  });
}

export type AbsenceClaim = "claimed" | "already" | "cap";
/**
 * Decide that this person gets the reply, and record it. The row for the
 * person, the action and its job are written together under a lock, so two
 * emails handled at once cannot both get one, and the daily cap holds.
 */
export async function claimAbsenceReply(db: Db, input: { accountId: string; absence: Pick<Absence, "id" | "name" | "body" | "dailyCap">; email: string; messageId: string; subject: string }): Promise<AbsenceClaim> {
  const { accountId, absence, messageId } = input;
  const { timezone } = await getAccountSettings(db, accountId);
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`absences:${accountId}`]);
    const [live] = await tx.query(`select 1 from mail_absences a where a.id = $1 and ${LIVE}`, [absence.id]);
    const [decision] = await tx.query<{ id: string }>("select id from decisions where mail_account_id = $1 and message_id = $2 for update", [accountId, messageId]);
    if (!live || !decision) return "already";
    const [today] = await tx.query<{ n: number }>("select count(*)::int as n from mail_absence_replies where mail_account_id = $1 and created_at >= date_trunc('day', now() at time zone $2) at time zone $2", [accountId, timezone]);
    const known = await tx.query("select 1 from mail_absence_replies where absence_id = $1 and email = $2", [absence.id, input.email]);
    if (known.length > 0) return "already";
    if (today!.n >= absence.dailyCap) return "cap";
    const actionId = `act_${randomUUID()}`;
    await tx.query("insert into mail_absence_replies (absence_id, email, mail_account_id, message_id, subject, action_id) values ($1, $2, $3, $4, $5, $6)", [absence.id, input.email, accountId, messageId, input.subject.slice(0, 300), actionId]);
    await tx.query(
      `insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason, asked, rule_name)
       values ($1, $2, (select coalesce(max(position), -1) + 1 from actions_log where decision_id = $2), 'reply', 2, $3, 'pending', $4, false, $5)`,
      [actionId, decision.id, JSON.stringify({ body: absence.body, automatic: "vacation" }), `Your vacation reply “${absence.name}”: once per person, only to people writing to you directly`, ABSENCE_RULE_NAME],
    );
    await enqueue(tx, { type: "execute-action", key: `absence:${absence.id}:${actionId}`, payload: { actionId } });
    return "claimed";
  });
}
export async function noteAbsenceSkip(db: Queryable, input: { accountId: string; absenceId: string; messageId: string; email: string; subject: string; reason: string }): Promise<void> {
  await db.query(
    "insert into mail_absence_skips (absence_id, message_id, mail_account_id, email, subject, reason) values ($1, $2, $3, $4, $5, $6) on conflict do nothing",
    [input.absenceId, input.messageId, input.accountId, input.email.slice(0, 254), input.subject.slice(0, 300), input.reason],
  );
}

export type AbsenceReply = { email: string; subject: string; messageId: string; createdAt: Date; status: string; error: string | null; decisionId: string | null };
export type AbsenceSkip = { email: string; subject: string; messageId: string; reason: string; createdAt: Date };
export async function absenceLog(db: Queryable, accountId: string, id: string): Promise<{ replies: AbsenceReply[]; skips: AbsenceSkip[]; reasons: { reason: string; count: number }[] }> {
  const [replies, skips, reasons] = await Promise.all([
    db.query(`select r.*, a.status, a.error, a.decision_id from mail_absence_replies r left join actions_log a on a.id = r.action_id where r.mail_account_id = $1 and r.absence_id = $2 order by r.created_at desc limit 200`, [accountId, id]),
    db.query("select * from mail_absence_skips where mail_account_id = $1 and absence_id = $2 order by created_at desc limit 100", [accountId, id]),
    db.query("select reason, count(*)::int as count from mail_absence_skips where mail_account_id = $1 and absence_id = $2 group by reason order by count desc, reason", [accountId, id]),
  ]);
  return {
    replies: replies.map((row) => ({ email: row.email, subject: row.subject, messageId: row.message_id, createdAt: row.created_at, status: row.status ?? "removed", error: row.error, decisionId: row.decision_id })),
    skips: skips.map((row) => ({ email: row.email, subject: row.subject, messageId: row.message_id, reason: row.reason, createdAt: row.created_at })),
    reasons: reasons.map((row) => ({ reason: row.reason, count: row.count })),
  };
}
