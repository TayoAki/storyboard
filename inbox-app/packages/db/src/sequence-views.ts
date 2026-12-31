import { renderStep } from "@app/core";
import type { Queryable } from "./db";
import { rowToSequence, sequenceSteps, type Sequence } from "./sequences";

/** What the sequence screens show. */

export type EnrollmentStatus = "active" | "drafted" | "held" | "finished" | "stopped";
export type SequenceCounts = { active: number; drafted: number; held: number; finished: number; stopped: number; started: number; replied: number; sent: number; failed: number };
export type SequenceSummary = Sequence & { counts: SequenceCounts };

const COUNTS = `select e.sequence_id, count(*)::int as started, count(*) filter (where e.status = 'active')::int as active, count(*) filter (where e.status = 'drafted')::int as drafted, count(*) filter (where e.status = 'held')::int as held,
    count(*) filter (where e.status = 'finished')::int as finished, count(*) filter (where e.status = 'stopped')::int as stopped, count(*) filter (where e.stop_code = 'reply')::int as replied
  from sequence_enrollments e where e.mail_account_id = $1 group by e.sequence_id`;
const SENT = `select e.sequence_id, count(*) filter (where q.status in ('sent', 'sent_by_user'))::int as sent, count(*) filter (where q.status in ('failed', 'unknown'))::int as failed
  from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id where q.mail_account_id = $1 group by e.sequence_id`;

export async function listSequences(db: Queryable, accountId: string): Promise<SequenceSummary[]> {
  const rows = await db.query(
    `select s.*, r.name as rule_name, c.active, c.drafted, c.held, c.finished, c.stopped, c.started, c.replied, x.sent, x.failed from sequences s left join rules r on r.id = s.enroll_rule_id
       left join (${COUNTS}) c on c.sequence_id = s.id left join (${SENT}) x on x.sequence_id = s.id
     where s.mail_account_id = $1 order by array_position(array['active', 'paused', 'archived'], s.status), lower(s.name)`, [accountId]);
  return Promise.all(rows.map(async (row) => ({
    ...rowToSequence(row, await sequenceSteps(db, row.id)),
    counts: Object.fromEntries(["active", "drafted", "held", "finished", "stopped", "started", "replied", "sent", "failed"].map((key) => [key, row[key] ?? 0])) as SequenceCounts,
  })));
}

/** Per step: how many had it, and how many answered before the next one. */
export async function stepResults(db: Queryable, accountId: string, sequenceId: string): Promise<Record<string, { sent: number; drafts: number; replies: number }>> {
  const rows = await db.query(
    `select q.step_id, count(*) filter (where q.status in ('sent', 'sent_by_user'))::int as sent, count(*) filter (where q.status = 'drafted')::int as drafts,
       count(*) filter (where e.stop_code = 'reply' and q.id = (select x.id from sequence_sends x where x.enrollment_id = e.id and x.status in ('sent', 'sent_by_user') order by x.finished_at desc limit 1))::int as replies
     from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id where q.mail_account_id = $1 and e.sequence_id = $2 group by q.step_id`, [accountId, sequenceId]);
  return Object.fromEntries(rows.map((row) => [row.step_id, { sent: row.sent, drafts: row.drafts, replies: row.replies }]));
}

export type EnrollmentView = {
  id: string; sequenceId: string; sequenceName: string; sequenceStatus: string; contactId: string; name: string | null; email: string; leadId: string | null; leadTitle: string | null; trusted: boolean;
  status: EnrollmentStatus; reason: string | null; stopCode: string | null; position: number; steps: number; runAt: Date | null; startedAt: Date; endedAt: Date | null; draftId: string | null; sendId: string | null;
};
const ENROLLMENTS = `select e.*, n.name as sequence_name, n.status as sequence_status, c.name, l.title as lead_title, coalesce(l.trusted, false) as trusted, (select count(*)::int from sequence_steps s where s.sequence_id = e.sequence_id) as steps,
    q.draft_id, q.id as send_id, count(*) over ()::int as total
  from sequence_enrollments e join sequences n on n.id = e.sequence_id join contacts c on c.id = e.contact_id left join leads l on l.id = e.lead_id
  left join lateral (select id, draft_id from sequence_sends q where q.enrollment_id = e.id and q.status in ('drafted', 'failed', 'unknown') order by q.created_at desc limit 1) q on e.status in ('drafted', 'held')
  where e.mail_account_id = $1`;
const toView = (row: any): EnrollmentView => ({
  id: row.id, sequenceId: row.sequence_id, sequenceName: row.sequence_name, sequenceStatus: row.sequence_status, contactId: row.contact_id, name: row.name, email: row.email, leadId: row.lead_id, leadTitle: row.lead_title, trusted: row.trusted,
  status: row.status, reason: row.reason, stopCode: row.stop_code, position: row.position, steps: row.steps, runAt: row.run_at, startedAt: row.started_at, endedAt: row.ended_at, draftId: row.draft_id, sendId: row.send_id,
});

export async function listEnrollments(db: Queryable, accountId: string, filter: { sequenceId?: string; contactId?: string; status?: EnrollmentStatus; waiting?: boolean } = {}, opts: { page?: number; pageSize?: number } = {}): Promise<{ people: EnrollmentView[]; total: number }> {
  const size = opts.pageSize ?? 50;
  const rows = await db.query(
    `${ENROLLMENTS} and ($2::text is null or e.sequence_id = $2) and ($3::text is null or e.contact_id = $3) and ($4::text is null or e.status = $4) and (not $5 or e.status in ('drafted', 'held'))
     order by array_position(array['held', 'drafted', 'active', 'finished', 'stopped'], e.status), e.run_at nulls last, e.started_at desc, e.id limit $6 offset $7`,
    [accountId, filter.sequenceId ?? null, filter.contactId ?? null, filter.status ?? null, filter.waiting ?? false, size, (Math.max(1, opts.page ?? 1) - 1) * size]);
  return { people: rows.map(toView), total: rows[0]?.total ?? 0 };
}

export type SequenceSend = {
  id: string; enrollmentId: string; sequenceId: string; sequenceName: string; contactId: string; name: string | null; to: string; stepNumber: number; mode: "draft" | "send"; modeReason: string | null; status: string;
  subject: string; body: string; threadId: string | null; draftId: string | null; error: string | null; createdAt: Date; finishedAt: Date | null;
};
const SENDS = `select q.*, e.sequence_id, e.contact_id, n.name as sequence_name, c.name, count(*) over ()::int as total from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id join sequences n on n.id = e.sequence_id join contacts c on c.id = e.contact_id where q.mail_account_id = $1`;
const toSend = (row: any): SequenceSend => ({
  id: row.id, enrollmentId: row.enrollment_id, sequenceId: row.sequence_id, sequenceName: row.sequence_name, contactId: row.contact_id, name: row.name, to: row.to_email, stepNumber: row.step_number, mode: row.mode, modeReason: row.mode_reason, status: row.status,
  subject: row.subject, body: row.body, threadId: row.thread_id, draftId: row.draft_id, error: row.error, createdAt: row.created_at, finishedAt: row.finished_at,
});
export const SEND_GROUPS = { sent: ["sent", "sent_by_user"], drafted: ["drafted"], problems: ["failed", "unknown"], dropped: ["dropped", "not_sent", "skipped"] } as const;
export type SendGroup = keyof typeof SEND_GROUPS;

/** Everything the sequences wrote, sent, or gave up, newest first. */
export async function listSequenceSends(db: Queryable, accountId: string, filter: { group?: SendGroup; sequenceId?: string; enrollmentId?: string } = {}, opts: { page?: number; pageSize?: number } = {}): Promise<{ sends: SequenceSend[]; total: number }> {
  const size = opts.pageSize ?? 50;
  const rows = await db.query(`${SENDS} and ($2::text[] is null or q.status = any($2)) and ($3::text is null or e.sequence_id = $3) and ($4::text is null or q.enrollment_id = $4) order by q.created_at desc, q.id limit $5 offset $6`,
    [accountId, filter.group ? [...SEND_GROUPS[filter.group]] : null, filter.sequenceId ?? null, filter.enrollmentId ?? null, size, (Math.max(1, opts.page ?? 1) - 1) * size]);
  return { sends: rows.map(toSend), total: rows[0]?.total ?? 0 };
}

export type StepPreview = { id: string; number: number; waitHours: number; mode: "draft" | "send"; subject: string; body: string; send: SequenceSend | null };
export type EnrollmentDetail = { person: EnrollmentView; steps: StepPreview[]; /** Attempts that are not the current one for their step. */ earlier: SequenceSend[]; events: { id: string; kind: string; text: string; by: string | null; at: Date }[] };

/** One person's way through a sequence: what they had, and what is still to come, filled in as it would go out now. */
export async function getEnrollment(db: Queryable, accountId: string, id: string): Promise<EnrollmentDetail | null> {
  const [row] = await db.query(`${ENROLLMENTS} and e.id = $2`, [accountId, id]);
  if (!row) return null;
  const person = toView(row);
  const [sequence] = await db.query("select closing_line from sequences where id = $1", [person.sequenceId]);
  const [who] = await db.query("select c.name, co.name as company from contacts c left join companies co on co.id = c.company_id where c.id = $1", [person.contactId]);
  const { sends } = await listSequenceSends(db, accountId, { enrollmentId: id }, { pageSize: 200 });
  const current = new Map<string, SequenceSend>();
  const rows = await db.query<{ id: string; step_id: string }>("select id, step_id from sequence_sends where enrollment_id = $1 and status not in ('dropped', 'not_sent') order by created_at", [id]);
  for (const { id: sendId, step_id } of rows) current.set(step_id, sends.find((send) => send.id === sendId)!);
  let subject: string | null = null;
  const steps = (await sequenceSteps(db, person.sequenceId)).map((step) => {
    const send = current.get(step.id) ?? null;
    const text = send ?? renderStep(step, { email: person.email, name: who?.name, company: who?.company }, { closingLine: sequence.closing_line, threadSubject: subject });
    subject = text.subject;
    return { id: step.id, number: step.position, waitHours: step.waitHours, mode: step.mode, subject: text.subject, body: text.body, send };
  });
  const shown = new Set(steps.map((step) => step.send?.id));
  const events = await db.query("select e.id, e.kind, e.text, e.at, coalesce(u.name, u.email) as by from people_events e left join users u on u.id = e.actor_user_id where e.enrollment_id = $1 order by e.at desc, e.id desc limit 200", [id]);
  return { person, steps, earlier: sends.filter((send) => !shown.has(send.id)), events: events.map((event) => ({ id: String(event.id), kind: event.kind, text: event.text, by: event.by, at: event.at })) };
}

export type UpcomingStep = { enrollment: EnrollmentView; at: Date; mode: "draft" | "send"; subject: string };
/** What the active sequences will do next, soonest first. Each time is the earliest: hours, limits and a reply can still change it. */
export async function upcomingSteps(db: Queryable, accountId: string, days: number, limit = 200): Promise<{ steps: UpcomingStep[]; total: number }> {
  const rows = await db.query(
    `select x.*, s.mode, s.subject, s.position as step_position, n2.auto_send, (select co.name from contacts c2 join companies co on co.id = c2.company_id where c2.id = x.contact_id) as company_name from (${ENROLLMENTS} and e.status = 'active' and n.status = 'active' and e.run_at < now() + make_interval(days => $2)) x
       join sequence_steps s on s.id = x.next_step_id join sequences n2 on n2.id = x.sequence_id order by x.run_at, x.id limit $3`, [accountId, days, limit]);
  return { total: rows[0]?.total ?? 0, steps: rows.map((row) => ({ enrollment: toView(row), at: row.run_at, mode: row.mode === "send" && row.auto_send && row.trusted ? "send" : "draft", subject: row.subject.trim() ? renderStep({ subject: row.subject, body: "" }, { email: row.email, name: row.name, company: row.company_name }).subject : "Reply in the same conversation" })) };
}

/** For the sidebar: drafts to send and questions to answer. */
export const countSequencesWaiting = async (db: Queryable, accountId: string) =>
  (await db.query<{ n: number }>("select count(*)::int as n from sequence_enrollments e join sequences s on s.id = e.sequence_id where e.mail_account_id = $1 and e.status in ('drafted', 'held') and s.status <> 'archived'", [accountId]))[0]?.n ?? 0;
