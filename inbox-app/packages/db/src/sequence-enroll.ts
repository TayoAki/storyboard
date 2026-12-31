import { isValidEmail, SEQUENCE_LIMITS } from "@app/core";
import type { Db, Queryable } from "./db";
import { doNotContactMatch } from "./do-not-contact";
import { lockSequences, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";
import { isAutomatedAddress } from "./reply-logic";
import { stopEnrollment, type EnrollmentRow } from "./sequence-run";
import { goToStep, sequenceSteps } from "./sequences";

/** Putting people into a sequence and taking them out. */

export type EnrollResult = { started: string[]; refused: { contactId: string; name: string; reason: string }[] };

/** Why somebody cannot start, or null. The caller holds `lockSequences`. */
async function whyNot(tx: Queryable, accountId: string, sequenceId: string, contactId: string, email: string, addresses: string[], own: string): Promise<string | null> {
  if (!isValidEmail(email)) return "No usable address";
  if (isAutomatedAddress(email)) return "Nobody reads mail sent to this address";
  if (addresses.includes(own)) return "This is you";
  const blocked = await doNotContactMatch(tx, accountId, [email, ...addresses]);
  if (blocked) return `On the do-not-contact list (${blocked.value})`;
  const [other] = await tx.query<{ name: string; same: boolean; live: boolean }>(
    `select n.name, e.sequence_id = $2 as same, e.status in ('active', 'drafted', 'held') as live from sequence_enrollments e join sequences n on n.id = e.sequence_id
     where e.contact_id = $1 and (e.status in ('active', 'drafted', 'held') or (e.sequence_id = $2 and exists (select 1 from sequence_sends q where q.enrollment_id = e.id and q.status in ('sent', 'sent_by_user', 'unknown')))) order by live desc limit 1`, [contactId, sequenceId]);
  if (!other) return null;
  if (other.live) return other.same ? "Already in this sequence" : `Already in “${other.name}”. One sequence at a time`;
  return "Has been through this sequence before";
}

/**
 * Start people in a sequence. Nobody gets two sequences at once, or the same
 * one twice. For a lead from a trusted form tool the address is the one the
 * tool reported; for everybody else it is their main address, and every step
 * only makes a draft. `by` is remembered: a step goes out by itself only
 * while whoever started it may still send.
 */
export async function enrollPeople(db: Db, accountId: string, sequenceId: string, people: { contactId: string; leadId?: string | null }[], by: { userId: string | null } | "rule"): Promise<EnrollResult> {
  if (people.length === 0) throw new PeopleError("Choose at least one person.");
  if (people.length > SEQUENCE_LIMITS.enrollAtOnce) throw new PeopleError(`Add up to ${SEQUENCE_LIMITS.enrollAtOnce} people at a time.`);
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [sequence] = await tx.query("select s.*, a.email as own from sequences s join mail_accounts a on a.id = s.mail_account_id where s.id = $1 and s.mail_account_id = $2", [sequenceId, accountId]);
    if (!sequence) throw peopleGone("sequence");
    if (sequence.status === "archived") throw new PeopleError("This sequence is archived.", 409);
    const [first] = await sequenceSteps(tx, sequenceId);
    if (!first) throw new PeopleError("This sequence has no steps.", 409);
    const result: EnrollResult = { started: [], refused: [] };
    for (const { contactId, leadId } of people) {
      const [person] = await tx.query("select c.id, c.name, array_agg(a.email order by a.is_primary desc, a.email) as emails from contacts c join people_addresses a on a.contact_id = c.id where c.id = $1 and c.mail_account_id = $2 group by c.id", [contactId, accountId]);
      if (!person) { result.refused.push({ contactId, name: "Unknown", reason: "This person was not found" }); continue; }
      const [lead] = await tx.query("select id, trusted, trusted_email from leads where contact_id = $1 and closed_at is null and ($2::text is null or id = $2) order by trusted desc, created_at limit 1", [contactId, leadId ?? null]);
      const email = lead?.trusted && person.emails.includes(lead.trusted_email) ? lead.trusted_email : person.emails[0];
      const reason = leadId && !lead ? "This lead is closed" : await whyNot(tx, accountId, sequenceId, contactId, email, person.emails, sequence.own.toLowerCase());
      if (reason) { result.refused.push({ contactId, name: person.name ?? email, reason }); continue; }
      const id = newId("en");
      const now = new Date();
      await tx.query("insert into sequence_enrollments (id, mail_account_id, sequence_id, contact_id, lead_id, email, next_step_id, started_at, started_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [id, accountId, sequenceId, contactId, lead?.id ?? null, email, first.id, now, by === "rule" ? null : by.userId ?? ""]);
      await recordPeopleEvent(tx, { accountId, contactId, leadId: lead?.id, enrollmentId: id, kind: "sequence_started", text: `Started in the sequence “${sequence.name}”${by === "rule" ? " by the lead rule" : ""}`, userId: by === "rule" ? null : by.userId });
      await goToStep(tx, accountId, { id, sequence_id: sequenceId, contact_id: contactId, lead_id: lead?.id ?? null }, first, now);
      result.started.push(id);
    }
    return result;
  });
}

/** Sequences that start by themselves for a new lead of this rule. Paused ones do not. */
export async function enrollFromRule(db: Db, accountId: string, ruleId: string, contactId: string, leadId: string): Promise<number> {
  const rows = await db.query<{ id: string }>("select id from sequences where mail_account_id = $1 and enroll_rule_id = $2 and status = 'active' order by created_at", [accountId, ruleId]);
  let started = 0;
  for (const { id } of rows) started += (await enrollPeople(db, accountId, id, [{ contactId, leadId }], "rule")).started.length;
  return started;
}

/** Take people out by hand. A step being sent at this very moment cannot be called back. Returns how many were stopped. */
export async function stopEnrollments(db: Db, accountId: string, ids: string[], userId: string | null): Promise<number> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const rows = await tx.query<EnrollmentRow>("select * from sequence_enrollments where mail_account_id = $1 and id = any($2) for update", [accountId, ids]);
    let stopped = 0;
    for (const row of rows) if (await stopEnrollment(tx, row, "user", "You took them out", userId)) stopped++;
    return stopped;
  });
}
