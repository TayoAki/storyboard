import type { Db, Queryable } from "./db";
import { blockContacts } from "./do-not-contact";
import { lockSequences, recordPeopleEvent } from "./people";
import { queueStep } from "./sequences";
import { settleDraft, stopEnrollment, type EnrollmentRow } from "./sequence-run";

/** What an email that arrives, or that the user writes, means for the sequences of the person it is about. */

const LIVE = "('active', 'drafted', 'held')";
/** Sequences of the person behind an address, and those that wrote in this conversation (somebody else there may answer). */
const about = (tx: Queryable, accountId: string, emails: string[], threadId: string | null) =>
  tx.query<EnrollmentRow>(
    `select e.* from sequence_enrollments e where e.mail_account_id = $1 and e.status in ${LIVE} and (
       lower(e.email) = any($2) or e.contact_id in (select contact_id from people_addresses where mail_account_id = $1 and email = any($2) and contact_id is not null)
       or ($3::text is not null and exists (select 1 from sequence_sends q where q.enrollment_id = e.id and q.thread_id = $3))) order by e.id for update of e`,
    [accountId, emails, threadId]);

export type SequenceAnswer = { messageId: string; threadId: string; from: string; at: Date; /** An out-of-office note: nobody has answered yet. */ automatic: boolean; /** They ask not to be written to. */ stop: boolean };
const AWAY_DAYS = 3;

/**
 * An email from somebody. Any answer ends their sequences at once. "Stop"
 * also puts them on the do-not-contact list, when the app has written to them
 * or has them as a lead. An automatic reply is not an answer: the next step
 * waits at least three more days.
 */
export async function noteAnswer(db: Db, accountId: string, answer: SequenceAnswer): Promise<{ stopped: number; blocked: boolean }> {
  const from = answer.from.trim().toLowerCase();
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    let blocked = false;
    if (answer.stop) {
      const [known] = await tx.query(
        `select 1 where exists (select 1 from leads_contacted where mail_account_id = $1 and email = $2)
           or exists (select 1 from people_addresses a where a.mail_account_id = $1 and a.email = $2 and a.contact_id is not null
             and (exists (select 1 from leads l where l.contact_id = a.contact_id) or exists (select 1 from sequence_enrollments e where e.contact_id = a.contact_id)))
           or exists (select 1 from sequence_sends where mail_account_id = $1 and (to_email = $2 or thread_id = $3))`, [accountId, from, answer.threadId]);
      if (known) {
        await blockContacts(tx, accountId, [{ kind: "address", value: from }], { source: "unsubscribe", note: "They asked not to be written to", messageId: answer.messageId });
        blocked = true;
      }
    }
    const people = (await about(tx, accountId, [from], answer.threadId)).filter((person) => answer.at > person.started_at || answer.stop);
    let stopped = 0;
    for (const person of people) {
      if (answer.automatic && !answer.stop) {
        const later = new Date(answer.at.getTime() + AWAY_DAYS * 86_400_000);
        const fresh = await recordPeopleEvent(tx, { accountId, contactId: person.contact_id, leadId: person.lead_id, enrollmentId: person.id, kind: "away", text: `An automatic reply came from ${from}, so the next step waits`, dedupeKey: `away:${person.id}:${answer.messageId}` });
        if (fresh && person.status === "active" && person.run_at && person.run_at < later) await queueStep(tx, accountId, person.id, later);
      } else if (await stopEnrollment(tx, person, answer.stop ? "unsubscribe" : "reply", answer.stop ? "They asked not to be written to" : "They replied")) stopped++;
    }
    return { stopped, blocked };
  });
}

/** An email came back. Only addresses a sequence or lead rule has written to are taken from its text, so a made-up one can do no harm. */
export async function noteBounce(db: Db, accountId: string, bounce: { messageId: string; threadId: string; addresses: string[]; permanent: boolean }): Promise<number> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const known = (await tx.query<{ email: string }>(
      `select distinct to_email as email from sequence_sends where mail_account_id = $1 and status in ('sending', 'sent', 'sent_by_user', 'unknown') and (to_email = any($2) or thread_id = $3)
       union select email from leads_contacted where mail_account_id = $1 and email = any($2)`, [accountId, bounce.addresses, bounce.threadId])).map((row) => row.email);
    if (known.length === 0) return 0;
    if (bounce.permanent) return (await blockContacts(tx, accountId, known.map((value) => ({ kind: "address" as const, value })), { source: "bounce", note: "An email to this address came back", messageId: bounce.messageId })).stopped;
    let held = 0;
    for (const person of await about(tx, accountId, known, null)) {
      if (await stopEnrollment(tx, person, "bounce", "An email to them could not be delivered for now")) held++;
    }
    return held;
  });
}

/** SQL: is this outgoing email one that a sequence or a lead rule sent? `$1` account, `$2` message id, `$3` recipients, `$4` subject, `$5` when. */
const OURS = `select 1 where exists (select 1 from sequence_sends q where q.mail_account_id = $1 and (q.message_id = $2 or (q.mode = 'send' and q.to_email = any($3)
      and (q.status in ('sending', 'unknown') or (q.subject = $4 and q.status = 'sent' and abs(extract(epoch from q.finished_at - $5::timestamptz)) < 900)))))
    or exists (select 1 from actions_log a join decisions d on d.id = a.decision_id where d.mail_account_id = $1 and a.type = 'send_lead_email'
      and (a.result->>'messageId' = $2 or (lower(a.params->>'to') = any($3) and (a.status in ('executing', 'unknown') or (a.status = 'applied' and a.params->>'subject' = $4 and abs(extract(epoch from a.applied_at - $5::timestamptz)) < 900)))))`;

export type Outgoing = { messageId: string; threadId: string; to: string[]; subject: string; at: Date };
export async function sentByTheApp(db: Queryable, accountId: string, message: Outgoing): Promise<boolean> {
  return (await db.query(OURS, [accountId, message.messageId, message.to.map((address) => address.toLowerCase()), message.subject, message.at])).length > 0;
}

/**
 * An email the user sent themselves. When it is the draft a sequence left for
 * them, the sequence goes on from there. Otherwise they have taken the
 * conversation over, and the sequence ends.
 */
export async function noteOwnEmail(db: Db, accountId: string, message: Outgoing): Promise<number> {
  const to = message.to.map((address) => address.trim().toLowerCase());
  const drafts = await db.query<{ id: string }>(
    `select q.id from sequence_sends q join sequence_enrollments e on e.id = q.enrollment_id where q.mail_account_id = $1 and q.status = 'drafted' and e.status = 'drafted' and q.to_email = any($2)
       and (q.draft_id = $3 or q.thread_id = $4) and q.created_at <= $5::timestamptz + interval '1 minute'`, [accountId, to, message.messageId, message.threadId, message.at]);
  if (drafts.length > 0) {
    for (const draft of drafts) await settleDraft(db, accountId, draft.id, "sent", { at: message.at, messageId: message.messageId });
    return 0;
  }
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    if (await sentByTheApp(tx, accountId, message)) return 0;
    let stopped = 0;
    for (const person of await about(tx, accountId, to, null)) if (message.at > person.started_at && (await stopEnrollment(tx, person, "wrote", "You wrote to them yourself"))) stopped++;
    return stopped;
  });
}
