import { randomUUID } from "node:crypto";
import { cleanName, isValidDigestTime, nextSendTime, SEQUENCE_LIMITS, stepProblems, windowOpens, type SendWindow, type StepInput } from "@app/core";
import type { Db, Queryable } from "./db";
import { isDuplicate, lockSequences, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";
import { enqueue } from "./queue";
import { quietHoursFor } from "./notify";

/** Follow-up sequences: writing, changing, pausing. Who is in them: sequence-enroll.ts. Whether a step may go: sequence-run.ts. */

export const SEQUENCE_JOBS = { step: "sequence-step", watch: "sequence-watch", /** Queued by a trigger on inbound_events (migration 302). */ answer: "sequence-answer" } as const;
export type SequenceStatus = "active" | "paused" | "archived";
export type SequenceStep = { id: string; position: number; waitHours: number; mode: "draft" | "send"; subject: string; body: string };
export type Sequence = {
  id: string; name: string; status: SequenceStatus; autoSend: boolean; dailyCap: number; sendDays: number[]; sendFrom: string; sendUntil: string; closingLine: string | null;
  enrollRuleId: string | null; enrollRuleName: string | null; /** Why the app paused it. */ pausedReason: string | null; version: number; createdAt: Date; updatedAt: Date; steps: SequenceStep[];
};

const toStep = (row: any): SequenceStep => ({ id: row.id, position: row.position, waitHours: row.wait_hours, mode: row.mode, subject: row.subject, body: row.body });
export const sequenceSteps = async (db: Queryable, sequenceId: string) => (await db.query("select * from sequence_steps where sequence_id = $1 order by position", [sequenceId])).map(toStep);
export const rowToSequence = (row: any, steps: SequenceStep[]): Sequence => ({
  id: row.id, name: row.name, status: row.status, autoSend: row.auto_send, dailyCap: row.daily_cap, sendDays: row.send_days, sendFrom: row.send_from, sendUntil: row.send_until, closingLine: row.closing_line,
  enrollRuleId: row.enroll_rule_id, enrollRuleName: row.rule_name ?? null, pausedReason: row.paused_reason, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at, steps,
});
export async function getSequence(db: Queryable, accountId: string, id: string): Promise<Sequence | null> {
  const [row] = await db.query("select s.*, r.name as rule_name from sequences s left join rules r on r.id = s.enroll_rule_id where s.id = $1 and s.mail_account_id = $2", [id, accountId]);
  return row ? rowToSequence(row, await sequenceSteps(db, id)) : null;
}

/** When this sequence may send: its own days and hours, and the mailbox's quiet hours. */
export async function sendWindow(db: Queryable, accountId: string, sequence: Pick<Sequence, "sendDays" | "sendFrom" | "sendUntil">): Promise<SendWindow> {
  const { quiet, timezone } = await quietHoursFor(db, accountId);
  return { days: sequence.sendDays, from: sequence.sendFrom, until: sequence.sendUntil, quiet, timezone };
}

/** Queue the job that looks at a person when their next step is due. A second job for the same person finds nothing to do. */
export async function queueStep(tx: Queryable, accountId: string, enrollmentId: string, runAt: Date): Promise<void> {
  await tx.query("update sequence_enrollments set run_at = $2 where id = $1", [enrollmentId, runAt]);
  await enqueue(tx, { type: SEQUENCE_JOBS.step, key: `${SEQUENCE_JOBS.step}:${enrollmentId}:${runAt.getTime()}:${randomUUID().slice(0, 8)}`, payload: { accountId, enrollmentId }, runAt });
}

/** When a step is due: its wait after the moment before, and for one that sends by itself, inside the hours it may. */
export function stepDueAt(anchor: Date, step: SequenceStep, autoSend: boolean, window: SendWindow, now = new Date()): Date {
  const at = new Date(Math.max(anchor.getTime() + step.waitHours * 3_600_000, now.getTime()));
  return autoSend && step.mode === "send" ? nextSendTime(at, window) : at;
}

/** Sends of a step that settle it for a person: it is not chosen again, wherever an edit moves it. */
export const HANDLED = "('drafted', 'sending', 'sent', 'sent_by_user', 'failed', 'unknown', 'skipped')";
/** The first step after a place in the sequence that the person has not had. */
export async function stepAfter(tx: Queryable, sequenceId: string, enrollmentId: string, position: number): Promise<SequenceStep | null> {
  const [row] = await tx.query(`select * from sequence_steps s where sequence_id = $1 and position > $3 and not exists (select 1 from sequence_sends q where q.enrollment_id = $2 and q.step_id = s.id and q.status in ${HANDLED}) order by position limit 1`, [sequenceId, enrollmentId, position]);
  return row ? toStep(row) : null;
}

/** Put a person on their next step, or finish. The caller holds `lockSequences`. */
export async function goToStep(tx: Queryable, accountId: string, enrollment: { id: string; sequence_id: string; contact_id: string; lead_id: string | null }, step: SequenceStep | null, anchor: Date): Promise<void> {
  if (!step) {
    await tx.query("update sequence_enrollments set status = 'finished', next_step_id = null, run_at = null, reason = null, ended_at = now() where id = $1", [enrollment.id]);
    await recordPeopleEvent(tx, { accountId, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: "sequence_finished", text: "Reached the end of the sequence" });
    return;
  }
  const [row] = await tx.query("select * from sequences where id = $1", [enrollment.sequence_id]);
  const sequence = rowToSequence(row, []);
  await tx.query("update sequence_enrollments set status = 'active', next_step_id = $2, position = $3, anchor_at = $4, reason = null where id = $1", [enrollment.id, step.id, step.position, anchor]);
  await queueStep(tx, accountId, enrollment.id, stepDueAt(anchor, step, sequence.autoSend, await sendWindow(tx, accountId, sequence)));
}

export type SequenceInput = {
  name: string; autoSend: boolean; dailyCap: number; sendDays: number[]; sendFrom: string; sendUntil: string; closingLine?: string | null; enrollRuleId?: string | null; steps: StepInput[];
  /** The version the user was editing. A save over a newer one is refused. */ version?: number;
};
/** Every problem by field, for the editor. */
export class SequenceInvalid extends PeopleError {
  constructor(public issues: Record<string, string>) {
    super(Object.values(issues)[0] ?? "Something is missing.");
  }
}

async function checkInput(db: Queryable, accountId: string, input: SequenceInput) {
  const issues = stepProblems(input.steps);
  const name = cleanName(input.name, SEQUENCE_LIMITS.name);
  if (!name) issues.name = "Give the sequence a name.";
  if (!Number.isInteger(input.dailyCap) || input.dailyCap < 1 || input.dailyCap > 100) issues.dailyCap = "Choose a limit from 1 to 100.";
  const days = [...new Set(input.sendDays)].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort();
  if (days.length === 0) issues.sendDays = "Choose at least one day.";
  if (!isValidDigestTime(input.sendFrom) || !isValidDigestTime(input.sendUntil) || input.sendFrom >= input.sendUntil) issues.sendHours = "The end must be later than the start, on the same day.";
  else if (input.autoSend && days.length > 0 && !windowOpens(await sendWindow(db, accountId, { sendDays: days, sendFrom: input.sendFrom, sendUntil: input.sendUntil }))) issues.sendHours = "Your quiet hours cover all of this time, so nothing could ever be sent.";
  const closing = input.closingLine?.trim() || null;
  if (closing && closing.length > SEQUENCE_LIMITS.closing) issues.closingLine = `Keep it under ${SEQUENCE_LIMITS.closing} characters.`;
  if (input.autoSend && !closing) issues.closingLine = "An email that goes out by itself must say how to make it stop.";
  if (input.enrollRuleId) {
    const [rule] = await db.query("select 1 from rules where id = $1 and mail_account_id = $2 and kind = 'lead_source'", [input.enrollRuleId, accountId]);
    if (!rule) issues.enrollRuleId = "Choose one of your lead rules.";
  }
  if (Object.keys(issues).length) throw new SequenceInvalid(issues);
  return { name: name!, days, closing };
}

const nameTaken = (error: unknown) => { throw isDuplicate(error) ? new SequenceInvalid({ name: "You already have a sequence with this name." }) : error; };

/** A new sequence starts paused: nothing happens until the user switches it on. `userId` is who answers for what it sends; without one it never sends by itself. */
export async function createSequence(db: Db, accountId: string, input: SequenceInput, userId: string | null): Promise<string> {
  const { name, days, closing } = await checkInput(db, accountId, input);
  const id = newId("sq");
  const [count] = await db.query<{ n: number }>("select count(*)::int as n from sequences where mail_account_id = $1", [accountId]);
  if (count!.n >= SEQUENCE_LIMITS.perAccount) throw new PeopleError(`You can have up to ${SEQUENCE_LIMITS.perAccount} sequences.`, 409);
  await db.tx(async (tx) => {
    await tx.query("insert into sequences (id, mail_account_id, name, auto_send, daily_cap, send_days, send_from, send_until, closing_line, enroll_rule_id, responsible_user_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
      [id, accountId, name, input.autoSend, input.dailyCap, days, input.sendFrom, input.sendUntil, closing, input.enrollRuleId ?? null, userId]);
    for (const [i, step] of input.steps.entries()) await insertStep(tx, id, i + 1, step);
  }).catch(nameTaken);
  return id;
}
const insertStep = (tx: Queryable, sequenceId: string, position: number, step: StepInput, id = newId("ss")) =>
  tx.query("insert into sequence_steps (id, sequence_id, position, wait_hours, mode, subject, body) values ($1, $2, $3, $4, $5, $6, $7)", [id, sequenceId, position, step.waitHours, step.mode, step.subject.trim(), step.body]);

/**
 * Change a sequence while people are in it. They keep their place: somebody
 * whose next step is still there stays on it, with its new text and wait;
 * when it was taken out they go on with what now follows the step before it. A step a
 * person already had is never repeated, wherever it is moved. An email that
 * was being prepared from the old text is not sent (see `version`).
 */
export async function updateSequence(db: Db, accountId: string, id: string, input: SequenceInput, userId: string | null): Promise<void> {
  const { name, days, closing } = await checkInput(db, accountId, input);
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [row] = await tx.query("select * from sequences where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) throw peopleGone("sequence");
    if (input.version !== undefined && input.version !== row.version) throw new PeopleError("This sequence was changed somewhere else. Reload the page to see the newer version.", 409);
    const before = await sequenceSteps(tx, id);
    const steps = input.steps.map((step) => ({ ...step, id: step.id && before.some((old) => old.id === step.id) ? step.id : newId("ss") }));
    if (new Set(steps.map((step) => step.id)).size !== steps.length) throw new PeopleError("The same step is in the list twice.");
    await tx.query("update sequences set name = $2, auto_send = $3, daily_cap = $4, send_days = $5, send_from = $6, send_until = $7, closing_line = $8, enroll_rule_id = $9, responsible_user_id = $10, version = version + 1, updated_at = now() where id = $1",
      [id, name, input.autoSend, input.dailyCap, days, input.sendFrom, input.sendUntil, closing, input.enrollRuleId ?? null, userId]);
    await tx.query("delete from sequence_steps where sequence_id = $1", [id]);
    for (const [i, step] of steps.entries()) await insertStep(tx, id, i + 1, step, step.id);

    const placeOf = (stepId: string | null) => steps.findIndex((step) => step.id === stepId) + 1; // 0: taken out
    const people = await tx.query("select * from sequence_enrollments where sequence_id = $1 and status in ('active', 'drafted', 'held') order by id", [id]);
    for (const person of people) {
      const place = placeOf(person.next_step_id);
      // Their step was taken out: go on after the one before it, wherever that is now.
      const earlier = place || Math.max(0, ...before.filter((old) => old.position < person.position).map((old) => placeOf(old.id)));
      if (person.status !== "active") {
        // Something is waiting for the user about this step. Remember where to go on from.
        await tx.query("update sequence_enrollments set position = $2, next_step_id = $3 where id = $1", [person.id, earlier, place ? person.next_step_id : null]);
        continue;
      }
      const next = place ? { ...steps[place - 1]!, position: place } : await stepAfter(tx, id, person.id, earlier);
      await goToStep(tx, accountId, person as any, next, person.anchor_at);
    }
  }).catch(nameTaken);
}

/**
 * Switch on, pause or archive. Pausing holds everyone where they are;
 * archiving stops them for good. Whoever switches it on answers from then on
 * for what it sends, also to the people somebody else put in.
 */
export async function setSequenceStatus(db: Db, accountId: string, id: string, status: SequenceStatus, userId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [row] = await tx.query("select * from sequences where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!row) throw peopleGone("sequence");
    if (row.status === status) return;
    await tx.query("update sequences set status = $2, paused_reason = null, updated_at = now() where id = $1", [id, status]);
    if (status === "archived") {
      const ended = await tx.query("update sequence_enrollments set status = 'stopped', stop_code = 'archived', reason = 'The sequence was archived', run_at = null, ended_at = now() where sequence_id = $1 and status in ('active', 'drafted', 'held') returning id, contact_id, lead_id", [id]);
      for (const person of ended) await recordPeopleEvent(tx, { accountId, contactId: person.contact_id, leadId: person.lead_id, enrollmentId: person.id, kind: "sequence_stopped", text: "Left the sequence: it was archived" });
    }
    if (status === "active") {
      await tx.query("update sequences set responsible_user_id = $2 where id = $1", [id, userId]);
      await tx.query("update sequence_enrollments set started_by = $2 where sequence_id = $1 and started_by is not null and status in ('active', 'drafted', 'held')", [id, userId ?? ""]);
      const now = new Date();
      for (const person of await tx.query("select id, run_at from sequence_enrollments where sequence_id = $1 and status = 'active'", [id])) await queueStep(tx, accountId, person.id, person.run_at > now ? person.run_at : now);
    }
  });
}

/** Only a sequence nobody was ever in can be deleted. Others are archived, so what they sent stays on record. */
export async function deleteSequence(db: Db, accountId: string, id: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    if ((await tx.query("select 1 from sequences where id = $1 and mail_account_id = $2 for update", [id, accountId])).length === 0) throw peopleGone("sequence");
    if ((await tx.query("select 1 from sequence_enrollments where sequence_id = $1 limit 1", [id])).length > 0) throw new PeopleError("People have been in this sequence. Archive it instead, so the record of what was sent stays.", 409);
    await tx.query("delete from sequences where id = $1", [id]);
  });
}
