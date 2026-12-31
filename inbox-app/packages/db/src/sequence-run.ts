import { DAY_MS, decideStep, nextSendTime, renderStep, type StepVerdict } from "@app/core";
import type { Db, Queryable } from "./db";
import { doNotContactMatch } from "./do-not-contact";
import { memberMay } from "./mailboxes";
import { lockSequences, newId, recordPeopleEvent } from "./people";
import { rowToRule } from "./repo";
import { goToStep, queueStep, rowToSequence, sendWindow, SEQUENCE_JOBS, sequenceSteps, stepAfter, type Sequence, type SequenceStep } from "./sequences";
import { enqueue } from "./queue";

/**
 * Whether a step may go out, asked twice: before its draft is written, and in
 * the transaction that claims the send. Both ask the same function, and both
 * hold `lockSequences`, as does everything that could change the answer: a
 * reply, a bounce, "stop", the do-not-contact list, a merge, an edit, a pause.
 * Roles are not under that lock; they are read in the same transaction.
 *
 *   saving → ready → sending → sent         sends by itself
 *   saving → drafted → sent_by_user         only makes a draft
 *
 * `ready` to `sending` is one guarded update, made right before the mail
 * provider is called. A job that finds its own send half done was interrupted:
 * the send becomes "unknown" and the person waits for the user's answer. It is
 * never sent again without one.
 */

export type StopCode = "reply" | "bounce" | "unsubscribe" | "do_not_contact" | "wrote" | "user" | "closed" | "merged" | "archived" | "draft_gone";
export type EnrollmentRow = { id: string; mail_account_id: string; sequence_id: string; contact_id: string; lead_id: string | null; email: string; status: string; next_step_id: string | null; position: number; anchor_at: Date; run_at: Date | null; started_at: Date; started_by: string | null };
export type SendRow = { id: string; enrollment_id: string; step_id: string; step_number: number; sequence_version: number; mode: "draft" | "send"; mode_reason: string | null; status: string; to_email: string; subject: string; body: string; draft_id: string | null; thread_id: string | null; message_id: string | null; job_id: string | null; claimed_at: Date | null; created_at: Date };

type Gate =
  | { go: "nothing" }
  /** Another job is on it, or the sequence is paused. */
  | { go: "wait"; until: Date; why: string }
  /** Nobody who may send stands behind it any more. */
  | { go: "pause"; reason: string }
  | { go: "stop"; code: StopCode; reason: string }
  | { go: "write"; verdict: Extract<StepVerdict, { mode: "send" | "draft" }>; enrollment: EnrollmentRow; sequence: Sequence; step: SequenceStep; addresses: string[] };

/** One person's sequence, and every address that is theirs. */
async function load(tx: Queryable, enrollmentId: string) {
  const [enrollment] = await tx.query<EnrollmentRow>("select * from sequence_enrollments where id = $1 for update", [enrollmentId]);
  if (!enrollment) return null;
  const addresses = await tx.query<{ email: string }>("select email from people_addresses where contact_id = $1", [enrollment.contact_id]);
  return { enrollment, addresses: [...new Set([enrollment.email, ...addresses.map((row) => row.email)])] };
}

/** Everything that must be true for a step to go on. The caller holds `lockSequences`. */
async function gate(tx: Queryable, enrollmentId: string, now: Date): Promise<Gate> {
  const loaded = await load(tx, enrollmentId);
  if (!loaded || loaded.enrollment.status !== "active") return { go: "nothing" };
  const { enrollment, addresses } = loaded;
  const accountId = enrollment.mail_account_id;
  const [row] = await tx.query("select * from sequences where id = $1", [enrollment.sequence_id]);
  const sequence = rowToSequence(row, await sequenceSteps(tx, enrollment.sequence_id));
  if (sequence.status === "archived") return { go: "stop", code: "archived", reason: "The sequence was archived" };

  const blocked = await doNotContactMatch(tx, accountId, addresses);
  if (blocked) return { go: "stop", code: blocked.source === "bounce" || blocked.source === "unsubscribe" ? blocked.source : "do_not_contact", reason: `${blocked.value} is on the do-not-contact list` };
  const [lead] = enrollment.lead_id ? await tx.query("select trusted, trusted_email, closed_at, source_rule_id from leads where id = $1", [enrollment.lead_id]) : [];
  if (lead?.closed_at) return { go: "stop", code: "closed", reason: "The lead was closed" };
  const answered = await tx.query(
    `select 1 from people_messages m where m.mail_account_id = $1 and m.direction = 'in' and not m.automatic and m.at > $3
       and (m.email = any($2) or m.thread_id in (select thread_id from sequence_sends where enrollment_id = $4 and thread_id is not null)) limit 1`, [accountId, addresses, enrollment.started_at, enrollment.id]);
  // An email from them that the app has seen but whose details are not in yet counts as an answer too.
  const seen = await tx.query(
    `select 1 from decisions d where d.mail_account_id = $1 and lower(d.from_email) = any($2) and d.created_at > $3 and not (d.status = 'skipped' and d.reason = 'Sent by the account owner')
       and not exists (select 1 from people_messages m where m.mail_account_id = $1 and m.message_id = d.message_id) limit 1`, [accountId, addresses, enrollment.started_at]);
  if (answered.length > 0 || seen.length > 0) return { go: "stop", code: "reply", reason: "They replied" };

  if (sequence.status === "paused") return { go: "nothing" }; // switching it on again queues everyone
  if (enrollment.run_at && enrollment.run_at > now) return { go: "nothing" }; // moved to later; that time has its own job
  const step = sequence.steps.find((entry) => entry.id === enrollment.next_step_id);
  if (!step) return { go: "nothing" };
  const busy = await tx.query("select 1 from sequence_sends where enrollment_id = $1 and step_id <> $2 and status in ('saving', 'ready', 'sending') limit 1", [enrollment.id, step.id]);
  if (busy.length > 0) return { go: "wait", until: new Date(now.getTime() + 5 * 60_000), why: "The step before is still being finished" };

  const [rule] = lead?.source_rule_id ? await tx.query("select * from rules where id = $1 and mail_account_id = $2", [lead.source_rule_id, accountId]) : [];
  // Counted over any 24 hours, which is never more than the lead rule's own count by calendar day.
  const [sent] = await tx.query(
    `with mine as (select sequence_id, coalesce(q.claimed_at, q.created_at) as at from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id
       where q.mail_account_id = $1 and q.mode = 'send' and q.status in ('sending', 'sent', 'unknown') and coalesce(q.claimed_at, q.created_at) > now() - interval '24 hours'),
     leads as (select contacted_at as at from leads_contacted where mail_account_id = $1 and contacted_at > now() - interval '24 hours')
     select (select count(*)::int from mine where sequence_id = $2) as by_sequence, (select count(*) from mine)::int + (select count(*) from leads)::int as by_all,
       least((select min(at) from mine), (select min(at) from leads)) as oldest`, [accountId, sequence.id]);
  const verdict = decideStep({
    sequence, step, email: enrollment.email, lead: lead ? { trusted: lead.trusted, trustedEmail: lead.trusted_email } : null, rule: rule ? rowToRule(rule) : null, sentBySequence: sent.by_sequence, sentByAll: sent.by_all,
  });
  if (verdict.mode === "draft") return { go: "write", verdict, enrollment, sequence, step, addresses };
  if (!(await stillMaySend(tx, accountId, [row.responsible_user_id ?? "", ...(enrollment.started_by === null ? [] : [enrollment.started_by])]))) return { go: "pause", reason: LOST_RIGHT };
  const window = await sendWindow(tx, accountId, sequence);
  if (verdict.mode === "later") return { go: "wait", until: nextSendTime(new Date(Math.max(now.getTime() + 60_000, new Date(sent.oldest ?? now).getTime() + DAY_MS + 1000)), window), why: verdict.reason };
  const allowed = nextSendTime(now, window);
  return allowed > now ? { go: "wait", until: allowed, why: "Outside the hours it may send" } : { go: "write", verdict, enrollment, sequence, step, addresses };
}

const LOST_RIGHT = "The person who set this up may no longer send email from this mailbox. Somebody who may send can check it and switch it on again.";
/** A sequence must not do for somebody what they may not do by hand. */
async function stillMaySend(tx: Queryable, accountId: string, userIds: string[]): Promise<boolean> {
  for (const userId of new Set(userIds)) if (!(await memberMay(tx, userId, accountId, "send"))) return false;
  return true;
}
const pause = (tx: Queryable, sequenceId: string, reason: string) =>
  tx.query("update sequences set status = 'paused', paused_reason = $2, updated_at = now() where id = $1 and status = 'active'", [sequenceId, reason]);

export async function stopEnrollment(tx: Queryable, enrollment: Pick<EnrollmentRow, "id" | "mail_account_id" | "contact_id" | "lead_id">, code: StopCode, reason: string, userId: string | null = null): Promise<boolean> {
  const rows = await tx.query("update sequence_enrollments set status = 'stopped', stop_code = $2, reason = $3, run_at = null, ended_at = now() where id = $1 and status in ('active', 'drafted', 'held') returning id", [enrollment.id, code, reason]);
  if (rows.length === 0) return false;
  await recordPeopleEvent(tx, { accountId: enrollment.mail_account_id, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: "sequence_stopped", text: `Left the sequence: ${reason}`, userId });
  return true;
}
/** Stop and wait for the user's answer. */
async function hold(tx: Queryable, enrollment: Pick<EnrollmentRow, "id" | "mail_account_id" | "contact_id" | "lead_id">, reason: string) {
  await tx.query("update sequence_enrollments set status = 'held', reason = $2, run_at = null where id = $1 and status = 'active'", [enrollment.id, reason]);
  await recordPeopleEvent(tx, { accountId: enrollment.mail_account_id, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: "sequence_held", text: reason });
}

export type Prepared = { do: "nothing" } | { do: "write" | "claim"; send: SendRow; enrollment: EnrollmentRow; addresses: string[]; replyTo: string | null };
const INTERRUPTED_AFTER = 15 * 60_000;

/** First look: may the step go on? If so, write down what it will say before anything happens in the mailbox. */
export async function prepareStep(db: Db, accountId: string, enrollmentId: string, jobId: string, now = new Date()): Promise<Prepared> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [live] = await tx.query<SendRow>(
      "select q.* from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id where q.enrollment_id = $1 and e.mail_account_id = $2 and q.status in ('saving', 'ready', 'sending') order by q.created_at desc limit 1 for update of q", [enrollmentId, accountId]);
    if (live && live.status !== "ready") {
      // Another job is on it, unless that was so long ago that it must have died.
      if (live.job_id !== jobId && now.getTime() - (live.claimed_at ?? live.created_at).getTime() < INTERRUPTED_AFTER) return { do: "nothing" as const };
      const loaded = await load(tx, enrollmentId);
      const sending = live.status === "sending";
      const reason = sending ? "Interrupted while sending. It may or may not have gone out: check your Sent folder." : "Interrupted while saving the draft. Look in your Drafts folder for a copy.";
      await tx.query("update sequence_sends set status = $2, error = $3, finished_at = now() where id = $1", [live.id, sending ? "unknown" : "failed", reason]);
      if (loaded) await hold(tx, loaded.enrollment, reason);
      return { do: "nothing" as const };
    }
    if (live) {
      // A draft an earlier attempt made and could not finish. The claim asks every question again, and cleans up.
      const loaded = (await load(tx, enrollmentId))!;
      await tx.query("update sequence_sends set job_id = $2 where id = $1", [live.id, jobId]);
      return { do: "claim" as const, send: { ...live, job_id: jobId }, ...loaded, replyTo: null };
    }

    const answer = await gate(tx, enrollmentId, now);
    if (answer.go !== "write") {
      if (answer.go === "nothing") return { do: "nothing" as const };
      const { enrollment } = (await load(tx, enrollmentId))!;
      if (answer.go === "wait") await queueStep(tx, accountId, enrollmentId, answer.until);
      else if (answer.go === "pause") await pause(tx, enrollment.sequence_id, answer.reason);
      else await stopEnrollment(tx, enrollment, answer.code, answer.reason);
      return { do: "nothing" as const };
    }
    const { enrollment, sequence, step, verdict, addresses } = answer;
    const [last] = await tx.query<{ thread_id: string | null; message_id: string | null; subject: string }>("select thread_id, message_id, subject from sequence_sends where enrollment_id = $1 and status in ('sent', 'sent_by_user') order by finished_at desc, created_at desc limit 1", [enrollmentId]);
    const [person] = await tx.query("select c.name, co.name as company from contacts c left join companies co on co.id = c.company_id where c.id = $1", [enrollment.contact_id]);
    const text = renderStep(step, { email: enrollment.email, name: person?.name, company: person?.company }, { closingLine: sequence.closingLine, threadSubject: last?.subject ?? null });
    const [send] = await tx.query<SendRow>(
      `insert into sequence_sends (id, mail_account_id, enrollment_id, step_id, step_number, sequence_version, mode, mode_reason, status, to_email, subject, body, thread_id, job_id, claimed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'saving', $9, $10, $11, $12, $13, now()) returning *`,
      [newId("se"), accountId, enrollmentId, step.id, step.position, sequence.version, verdict.mode, verdict.reason, enrollment.email, text.subject, text.body, text.continues ? last?.thread_id ?? null : null, jobId]);
    return { do: "write" as const, send: send!, enrollment, addresses, replyTo: text.continues && last?.thread_id ? last.message_id : null };
  });
}

/** The draft exists. One that is only a draft now waits for the user. Returns false when the send was given up meanwhile: the draft must go again. */
export async function draftSaved(db: Db, accountId: string, send: SendRow, draft: { draftId: string; threadId: string | null }): Promise<boolean> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const { enrollment } = (await load(tx, send.enrollment_id)) ?? {};
    const only = send.mode === "draft";
    // Something happened while it was being saved: a reply, an edit, a pause.
    const still = enrollment?.status === "active" && enrollment.next_step_id === send.step_id;
    if (only && !still) return drop(tx, send.id, "It was not needed any more");
    const rows = await tx.query("update sequence_sends set status = $2, draft_id = $3, thread_id = coalesce($4, thread_id) where id = $1 and status = 'saving' returning id", [send.id, only ? "drafted" : "ready", draft.draftId, draft.threadId]);
    if (rows.length === 0) return false;
    if (only) await leaveAsDraft(tx, enrollment!, send);
    return true;
  });
}
async function drop(tx: Queryable, sendId: string, why: string): Promise<false> {
  await tx.query("update sequence_sends set status = 'dropped', error = $2, finished_at = now() where id = $1 and status in ('saving', 'ready')", [sendId, why]);
  return false;
}
async function leaveAsDraft(tx: Queryable, enrollment: EnrollmentRow, send: SendRow) {
  await tx.query("update sequence_enrollments set status = 'drafted', run_at = null, reason = null where id = $1", [enrollment.id]);
  await recordPeopleEvent(tx, { accountId: enrollment.mail_account_id, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: "step_drafted", text: `Draft ready for step ${send.step_number}: ${send.subject}`, detail: { sendId: send.id } });
  await queueWatch(tx, enrollment.mail_account_id, send.id, 0);
}

/** The draft could not be saved. It may exist all the same, so the user looks before it is tried again. */
export async function draftFailed(db: Db, accountId: string, send: SendRow, error: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const rows = await tx.query("update sequence_sends set status = 'failed', error = $2, finished_at = now() where id = $1 and status = 'saving' returning id", [send.id, error.slice(0, 500)]);
    const loaded = await load(tx, send.enrollment_id);
    if (rows.length && loaded) await hold(tx, loaded.enrollment, `The draft for step ${send.step_number} could not be saved: ${error.slice(0, 200)}`);
  });
}

export type Claim = "send" | "drop" | "leave_draft" | "gone";
/**
 * The last look, in the same transaction as the claim. "send": the row is now
 * `sending` and this caller, alone, may call the provider once. "drop": the
 * draft is not needed and must be deleted. "leave_draft": it may not go out by
 * itself (any more), so it stays for the user. "gone": somebody else has it.
 * `edited` says the draft is no longer what the app wrote.
 */
export async function claimStep(db: Db, accountId: string, sendId: string, opts: { edited?: boolean; now?: Date } = {}): Promise<Claim> {
  const now = opts.now ?? new Date();
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [send] = await tx.query<SendRow>("select * from sequence_sends where id = $1 and mail_account_id = $2 for update", [sendId, accountId]);
    if (!send || send.status !== "ready") return "gone";
    const answer = await gate(tx, send.enrollment_id, now);
    if (answer.go === "stop") {
      await drop(tx, sendId, answer.reason);
      await stopEnrollment(tx, (await load(tx, send.enrollment_id))!.enrollment, answer.code, answer.reason);
      return "drop";
    }
    if (answer.go === "wait") {
      await drop(tx, sendId, answer.why);
      await queueStep(tx, accountId, send.enrollment_id, answer.until);
      return "drop";
    }
    if (answer.go === "pause") {
      await drop(tx, sendId, answer.reason);
      await pause(tx, (await load(tx, send.enrollment_id))!.enrollment.sequence_id, answer.reason);
      return "drop";
    }
    if (answer.go === "nothing") return (await drop(tx, sendId, "It was stopped, paused or moved")) || "drop";
    // Edited since the draft was written: write it again from the new text.
    if (answer.step.id !== send.step_id || answer.sequence.version !== send.sequence_version || answer.enrollment.email !== send.to_email) {
      await drop(tx, sendId, "The sequence was changed");
      await queueStep(tx, accountId, send.enrollment_id, now);
      return "drop";
    }
    if (answer.verdict.mode === "draft" || opts.edited) {
      await tx.query("update sequence_sends set status = 'drafted', mode = 'draft', mode_reason = $2 where id = $1", [sendId, opts.edited ? "You changed the draft before it went out" : answer.verdict.reason]);
      await leaveAsDraft(tx, answer.enrollment, send);
      return "leave_draft";
    }
    const claimed = await tx.query("update sequence_sends set status = 'sending', claimed_at = now() where id = $1 and status = 'ready' returning id", [sendId]);
    return claimed.length === 1 ? "send" : "gone";
  });
}

/** Somebody deleted the draft in the moment between saving and sending. That is taken as "no". */
export async function draftVanished(db: Db, accountId: string, sendId: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [send] = await tx.query<SendRow>("select * from sequence_sends where id = $1 and mail_account_id = $2 and status = 'ready' for update", [sendId, accountId]);
    if (!send) return;
    await drop(tx, sendId, "The draft was deleted before it went out");
    const loaded = await load(tx, send.enrollment_id);
    if (loaded) await stopEnrollment(tx, loaded.enrollment, "draft_gone", "The draft was deleted");
  });
}

/** Go on after a step that is settled: the next wait starts now. */
async function advance(tx: Queryable, accountId: string, send: SendRow, at: Date) {
  const { enrollment } = (await load(tx, send.enrollment_id)) ?? {};
  if (!enrollment || !["active", "drafted", "held"].includes(enrollment.status)) return; // stopped meanwhile
  const moved = enrollment.next_step_id !== null && enrollment.next_step_id !== send.step_id; // an edit took the step out and put them on another
  await goToStep(tx, accountId, enrollment, await stepAfter(tx, enrollment.sequence_id, enrollment.id, moved ? enrollment.position - 1 : enrollment.position), at);
}

export async function stepSent(db: Db, accountId: string, send: SendRow, result: { messageId: string | null; threadId?: string | null }): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [row] = await tx.query<SendRow>("update sequence_sends set status = 'sent', message_id = $2, thread_id = coalesce($3, thread_id), error = null, finished_at = now() where id = $1 and status in ('sending', 'unknown') returning *", [send.id, result.messageId, result.threadId ?? null]);
    if (!row) return;
    const { enrollment } = (await load(tx, send.enrollment_id)) ?? {};
    if (enrollment) await recordPeopleEvent(tx, { accountId, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: "step_sent", text: `Sent step ${row.step_number}: ${row.subject}`, detail: { sendId: row.id }, dedupeKey: `sent:${row.id}` });
    await advance(tx, accountId, row, new Date());
  });
}

/** The provider refused it. Not tried again by itself: it may have gone out all the same. */
export async function stepFailed(db: Db, accountId: string, send: SendRow, error: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const rows = await tx.query("update sequence_sends set status = 'failed', error = $2, finished_at = now() where id = $1 and status = 'sending' returning id", [send.id, error.slice(0, 500)]);
    const loaded = await load(tx, send.enrollment_id);
    if (rows.length && loaded) await hold(tx, loaded.enrollment, `Step ${send.step_number} could not be sent: ${error.slice(0, 200)}`);
  });
}

// ---- drafts waiting for the user --------------------------------------------

/** Look again whether the user sent or deleted a draft: soon at first, then less and less often. */
export async function queueWatch(tx: Queryable, accountId: string, sendId: string, looks: number): Promise<void> {
  const minutes = Math.min(360, 2 * 2 ** looks);
  await enqueue(tx, { type: SEQUENCE_JOBS.watch, key: `${SEQUENCE_JOBS.watch}:${sendId}:${looks}`, payload: { accountId, sendId, looks }, runAt: new Date(Date.now() + minutes * 60_000) });
}
export async function draftBeingWatched(db: Queryable, accountId: string, sendId: string): Promise<SendRow | null> {
  const [row] = await db.query<SendRow>("select q.* from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id where q.id = $1 and q.mail_account_id = $2 and q.status = 'drafted' and e.status = 'drafted'", [sendId, accountId]);
  return row ?? null;
}
/** The user sent the draft (`sent`), deleted it (`deleted`), or chose to go on without it (`skip`). */
export async function settleDraft(db: Db, accountId: string, sendId: string, outcome: "sent" | "deleted" | "skip", info: { at?: Date; messageId?: string | null; userId?: string | null } = {}): Promise<boolean> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const status = { sent: "sent_by_user", deleted: "dropped", skip: "skipped" }[outcome];
    const [send] = await tx.query<SendRow>("update sequence_sends set status = $3, message_id = coalesce($4, message_id), finished_at = coalesce($5, now()) where id = $1 and mail_account_id = $2 and status = 'drafted' returning *", [sendId, accountId, status, info.messageId ?? null, info.at ?? null]);
    if (!send) return false;
    const { enrollment } = (await load(tx, send.enrollment_id)) ?? {};
    if (!enrollment || enrollment.status !== "drafted") return true;
    if (outcome === "deleted") return stopEnrollment(tx, enrollment, "draft_gone", "The draft was deleted");
    await recordPeopleEvent(tx, { accountId, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId: enrollment.id, kind: outcome === "sent" ? "step_sent" : "step_skipped", text: outcome === "sent" ? `You sent step ${send.step_number}: ${send.subject}` : `Skipped step ${send.step_number}`, userId: info.userId, dedupeKey: `sent:${send.id}` });
    await advance(tx, accountId, send, info.at ?? new Date());
    return true;
  });
}

export type HeldAnswer = "went_out" | "try_again" | "skip";
/** The user's answer about a step that failed or may have gone out. "Try again" queues one new attempt; the old one stays on record. */
export async function answerHeld(db: Db, accountId: string, enrollmentId: string, answer: HeldAnswer, userId: string | null): Promise<boolean> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [enrollment] = await tx.query<EnrollmentRow>("select * from sequence_enrollments where id = $1 and mail_account_id = $2 and status = 'held' for update", [enrollmentId, accountId]);
    if (!enrollment) return false;
    const [send] = await tx.query<SendRow>("select * from sequence_sends where enrollment_id = $1 and status in ('failed', 'unknown') order by created_at desc limit 1 for update", [enrollmentId]);
    if (!send) return false;
    await tx.query("update sequence_sends set status = $2 where id = $1", [send.id, { went_out: "sent", try_again: "not_sent", skip: "skipped" }[answer]]);
    const text = { went_out: `You said step ${send.step_number} went out`, try_again: `You asked to try step ${send.step_number} again`, skip: `Skipped step ${send.step_number}` }[answer];
    await recordPeopleEvent(tx, { accountId, contactId: enrollment.contact_id, leadId: enrollment.lead_id, enrollmentId, kind: "sequence_answer", text, userId });
    const [step] = enrollment.next_step_id === send.step_id ? (await sequenceSteps(tx, enrollment.sequence_id)).filter((entry) => entry.id === send.step_id) : [];
    // The wait before it is over already: anchored so that it is due now.
    if (answer === "try_again" && step) await goToStep(tx, accountId, enrollment, step, new Date(Date.now() - step.waitHours * 3_600_000));
    else await advance(tx, accountId, send, new Date());
    return true;
  });
}
