import { cleanName, isValidEmail } from "@app/core";
import type { Db, Queryable } from "./db";
import { makeStages, type StageKind } from "./lead-stages";
import { ensureContact, lockSequences, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";

/** Leads: who might buy, where they stand, and how they came in. */

export type Lead360 = {
  id: string; title: string; contactId: string; contactName: string | null; email: string; companyId: string | null; companyName: string | null;
  stageId: string; stageName: string; kind: StageKind; stageSince: Date; valueCents: number | null; currency: string; ownerId: string | null; ownerName: string | null;
  source: string; createdBy: "rule" | "hand" | "import" | "log" | "sample"; ruleId: string | null; ruleName: string | null; trusted: boolean; trustedEmail: string | null; messageId: string | null;
  nextStep: string | null; /** YYYY-MM-DD */ nextStepOn: string | null; lostReasonId: string | null; lostReason: string | null; lostNote: string | null;
  lastAt: Date | null; sequence: { enrollmentId: string; name: string; status: string } | null; createdAt: Date; closedAt: Date | null;
};

const SELECT = `
  select l.*, l.next_step_on::text as next_on, c.name as contact_name, c.company_id, co.name as company_name, a.email, a.last_at, s.name as stage_name, s.kind, s.position as stage_position,
    coalesce(u.name, u.email) as owner_name, r.name as rule_name, x.name as lost_reason, q.id as enrollment_id, q.name as sequence_name, q.status as sequence_status, count(*) over ()::int as total
  from leads l join contacts c on c.id = l.contact_id join lead_stages s on s.id = l.stage_id
  left join lateral (select (array_agg(email order by is_primary desc, email))[1] as email, max(greatest(last_in_at, last_out_at)) as last_at from people_addresses where contact_id = c.id) a on true
  left join companies co on co.id = c.company_id left join users u on u.id = l.owner_user_id left join rules r on r.id = l.source_rule_id left join lead_lost_reasons x on x.id = l.lost_reason_id
  left join lateral (select e.id, e.status, n.name from sequence_enrollments e join sequences n on n.id = e.sequence_id where e.contact_id = c.id and e.status in ('active', 'drafted', 'held') order by e.started_at desc limit 1) q on true
  where l.mail_account_id = $1`;

const toLead = (row: any): Lead360 => ({
  id: row.id, title: row.title, contactId: row.contact_id, contactName: row.contact_name, email: row.email ?? "", companyId: row.company_id, companyName: row.company_name,
  stageId: row.stage_id, stageName: row.stage_name, kind: row.kind, stageSince: row.stage_since, valueCents: row.value_cents === null ? null : Number(row.value_cents), currency: row.currency, ownerId: row.owner_user_id, ownerName: row.owner_name,
  source: row.source, createdBy: row.created_by, ruleId: row.source_rule_id, ruleName: row.rule_name, trusted: row.trusted, trustedEmail: row.trusted_email, messageId: row.source_message_id,
  nextStep: row.next_step, nextStepOn: row.next_on, lostReasonId: row.lost_reason_id, lostReason: row.lost_reason, lostNote: row.lost_note,
  lastAt: row.last_at, sequence: row.enrollment_id ? { enrollmentId: row.enrollment_id, name: row.sequence_name, status: row.sequence_status } : null, createdAt: row.created_at, closedAt: row.closed_at,
});

export type LeadFilter = { q?: string; stageId?: string; source?: string; ownerId?: string; state?: "open" | "won" | "lost"; contactId?: string; companyId?: string; /** With a next step dated on or before this day. */ dueBy?: string; lostReasonId?: string };
export const LEAD_SORTS = { newest: "l.created_at desc", value: "l.value_cents desc nulls last", stage: "s.position, l.stage_since", quiet: "a.last_at asc nulls first", due: "l.next_step_on nulls last", name: "lower(l.title)" } as const;
export type LeadSort = keyof typeof LEAD_SORTS;

export async function listLeads(db: Queryable, accountId: string, filter: LeadFilter = {}, opts: { sort?: LeadSort; page?: number; pageSize?: number } = {}): Promise<{ leads: Lead360[]; total: number }> {
  const params: unknown[] = [accountId];
  const p = (value: unknown) => `$${params.push(value)}`;
  let where = "";
  if (filter.q?.trim()) { const text = p(`%${filter.q.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%`); where += ` and (l.title ilike ${text} or c.name ilike ${text} or co.name ilike ${text} or a.email ilike ${text} or l.source ilike ${text})`; }
  if (filter.stageId) where += ` and l.stage_id = ${p(filter.stageId)}`;
  if (filter.source) where += ` and l.source = ${p(filter.source)}`;
  if (filter.ownerId) where += filter.ownerId === "none" ? " and l.owner_user_id is null" : ` and l.owner_user_id = ${p(filter.ownerId)}`;
  if (filter.state) where += ` and s.kind = ${p(filter.state)}`;
  if (filter.contactId) where += ` and l.contact_id = ${p(filter.contactId)}`;
  if (filter.companyId) where += ` and c.company_id = ${p(filter.companyId)}`;
  if (filter.dueBy) where += ` and l.next_step_on <= ${p(filter.dueBy)}::date`;
  if (filter.lostReasonId) where += filter.lostReasonId === "none" ? " and l.lost_reason_id is null" : ` and l.lost_reason_id = ${p(filter.lostReasonId)}`;
  const size = Math.max(1, Math.min(10_000, opts.pageSize ?? 50));
  const rows = await db.query(`${SELECT}${where} order by ${LEAD_SORTS[opts.sort ?? "newest"]}, l.id limit ${p(size)} offset ${p((Math.max(1, opts.page ?? 1) - 1) * size)}`, params);
  return { leads: rows.map(toLead), total: rows[0]?.total ?? 0 };
}
export async function getLead(db: Queryable, accountId: string, id: string): Promise<Lead360 | null> {
  const [row] = await db.query(`${SELECT} and l.id = $2`, [accountId, id]);
  return row ? toLead(row) : null;
}

/** People who may own a lead: everyone who uses this mailbox. */
export const leadOwners = (db: Queryable, accountId: string) => db.query<{ id: string; name: string }>("select u.id, coalesce(u.name, u.email) as name from mailbox_members m join users u on u.id = m.user_id where m.mailbox_id = $1 order by 2", [accountId]);
export const leadSources = async (db: Queryable, accountId: string) => (await db.query<{ source: string }>("select source from leads where mail_account_id = $1 group by source order by count(*) desc, source limit 100", [accountId])).map((row) => row.source);

export type LeadValues = { title?: string; value?: number | null; currency?: string; ownerId?: string | null; source?: string; nextStep?: string | null; nextStepOn?: string | null };
async function cleanLead(tx: Queryable, accountId: string, input: LeadValues) {
  const out: Record<string, unknown> = {};
  if (input.title !== undefined) { out.title = cleanName(input.title, 160); if (!out.title) throw new PeopleError("Give the lead a name.", 400, "title"); }
  if (input.value !== undefined) {
    if (input.value !== null && (!Number.isFinite(input.value) || input.value < 0 || input.value > 1e12)) throw new PeopleError("Enter an amount of zero or more.", 400, "value");
    out.value_cents = input.value === null ? null : Math.round(input.value * 100);
  }
  if (input.currency !== undefined) { if (!/^[A-Z]{3}$/.test(input.currency)) throw new PeopleError("Use a three-letter currency code, such as USD.", 400, "currency"); out.currency = input.currency; }
  if (input.ownerId !== undefined) {
    if (input.ownerId !== null && !(await leadOwners(tx, accountId)).some((owner) => owner.id === input.ownerId)) throw new PeopleError("Choose someone who uses this mailbox.", 400, "ownerId");
    out.owner_user_id = input.ownerId;
  }
  if (input.source !== undefined) { out.source = cleanName(input.source, 80); if (!out.source) throw new PeopleError("Say where the lead came from.", 400, "source"); }
  if (input.nextStep !== undefined) out.next_step = cleanName(input.nextStep, 200);
  if (input.nextStepOn !== undefined) {
    if (input.nextStepOn && (!/^\d{4}-\d{2}-\d{2}$/.test(input.nextStepOn) || Number.isNaN(Date.parse(input.nextStepOn)))) throw new PeopleError("Choose a date.", 400, "nextStepOn");
    out.next_step_on = input.nextStepOn || null;
  }
  return out;
}

const firstStage = async (tx: Queryable, accountId: string) => {
  await makeStages(tx, accountId);
  return (await tx.query<{ id: string; name: string }>("select id, name from lead_stages where mail_account_id = $1 and kind = 'open' order by position limit 1", [accountId]))[0]!;
};

export type NewLead = LeadValues & { contactId?: string; email?: string; name?: string | null; company?: string | null; stageId?: string };
/** A lead added by hand, for somebody known or for a new address. It is never "trusted": sequences only make drafts for it. */
export async function createLead(db: Db, accountId: string, input: NewLead, userId: string | null): Promise<string> {
  return db.tx(async (tx) => {
    let contactId = input.contactId;
    if (contactId) {
      if ((await tx.query("select 1 from contacts where id = $1 and mail_account_id = $2 for share", [contactId, accountId])).length === 0) throw peopleGone("person");
    } else {
      const email = input.email?.trim().toLowerCase() ?? "";
      if (!isValidEmail(email)) throw new PeopleError("Enter their email address.", 400, "email");
      contactId = (await ensureContact(tx, accountId, { email, name: input.name, nameByUser: true, companyName: input.company, source: "lead" })).id;
    }
    const first = await firstStage(tx, accountId);
    let stage: { id: string; name: string; kind?: string } = first;
    if (input.stageId) {
      const [chosen] = await tx.query<{ id: string; name: string; kind: string }>("select id, name, kind from lead_stages where id = $1 and mail_account_id = $2", [input.stageId, accountId]);
      if (!chosen || chosen.kind !== "open") throw new PeopleError("Start a lead in an open stage.", 400, "stageId");
      stage = chosen;
    }
    const [person] = await tx.query("select c.name, co.name as company, (select email from people_addresses a where a.contact_id = c.id order by is_primary desc limit 1) as email from contacts c left join companies co on co.id = c.company_id where c.id = $1", [contactId]);
    const values = await cleanLead(tx, accountId, { ...input, title: input.title?.trim() || person.company || person.name || person.email, source: input.source?.trim() || "Added by hand", ownerId: input.ownerId === undefined ? userId : input.ownerId });
    return insertLead(tx, accountId, { ...values, contact_id: contactId, stage_id: stage.id, created_by: "hand" }, { stageName: stage.name, userId, text: "Lead added by hand" });
  });
}

async function insertLead(tx: Queryable, accountId: string, values: Record<string, unknown>, event: { stageName: string; userId: string | null; text: string }): Promise<string> {
  const id = newId("ld");
  const columns = ["id", "mail_account_id", ...Object.keys(values)];
  await tx.query(`insert into leads (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")})`, [id, accountId, ...Object.values(values)]);
  await recordPeopleEvent(tx, { accountId, contactId: values.contact_id as string, leadId: id, kind: "lead_created", text: event.text, detail: { to: values.stage_id, toName: event.stageName }, userId: event.userId });
  return id;
}

export type RuleLead = { messageId: string; email: string; name?: string | null; company?: string | null; ruleId: string; ruleName: string; at: Date; /** Matched by fixed conditions from a verified sender, by a rule allowed to send by itself. Decided by the worker. */ trusted: boolean; createdBy?: "rule" | "log" };
/**
 * A lead a rule found. One email makes one lead, however often it is
 * processed. Somebody with an open lead who asks again gets a line in their
 * history instead of a second lead.
 */
export async function createLeadFromRule(db: Db, accountId: string, input: RuleLead): Promise<{ leadId: string; contactId: string; made: boolean }> {
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`lead:${accountId}:${input.email.toLowerCase()}`]);
    const { id: contactId } = await ensureContact(tx, accountId, { email: input.email, name: input.name, companyName: input.company, source: "lead" });
    const [known] = await tx.query<{ id: string }>("select id from leads where mail_account_id = $1 and source_message_id = $2", [accountId, input.messageId]);
    if (known) return { leadId: known.id, contactId, made: false };
    const [open] = await tx.query<{ id: string }>("select id from leads where contact_id = $1 and closed_at is null order by created_at limit 1", [contactId]);
    if (open) {
      await recordPeopleEvent(tx, { accountId, contactId, leadId: open.id, kind: "lead_again", text: `Asked again through “${input.ruleName}”`, dedupeKey: `again:${input.messageId}`, at: input.at });
      return { leadId: open.id, contactId, made: false };
    }
    const stage = await firstStage(tx, accountId);
    const title = cleanName(input.company, 160) ?? cleanName(input.name, 160) ?? input.email;
    const leadId = await insertLead(tx, accountId, {
      contact_id: contactId, stage_id: stage.id, title, source: cleanName(input.ruleName, 80) ?? "Lead rule", created_by: input.createdBy ?? "rule", source_rule_id: input.ruleId, source_message_id: input.messageId,
      trusted: input.trusted, trusted_email: input.trusted ? input.email.toLowerCase() : null, created_at: input.at, stage_since: input.at,
    }, { stageName: stage.name, userId: null, text: `Lead found by the rule “${input.ruleName}”` });
    return { leadId, contactId, made: true };
  });
}

/** Leads the lead rules handled before this pipeline existed. How they were verified is no longer on record, so none of them is trusted. */
export async function importLeadsFromLog(db: Db, accountId: string): Promise<number> {
  const rows = await db.query(
    `select a.params->>'to' as email, a.rule_id, coalesce(a.rule_name, d.rule_name, 'Lead rule') as rule_name, d.message_id, d.created_at from actions_log a join decisions d on d.id = a.decision_id join rules r on r.id = a.rule_id
     where d.mail_account_id = $1 and a.type = 'send_lead_email' and a.params->>'to' is not null
       and not exists (select 1 from leads l where l.mail_account_id = $1 and (l.source_message_id = d.message_id or l.contact_id in (select contact_id from people_addresses p where p.mail_account_id = $1 and p.email = lower(a.params->>'to'))))
     order by d.created_at limit 2000`, [accountId]);
  let made = 0;
  for (const row of rows) if (isValidEmail(row.email) && (await createLeadFromRule(db, accountId, { messageId: row.message_id, email: row.email, ruleId: row.rule_id, ruleName: row.rule_name, at: row.created_at, trusted: false, createdBy: "log" })).made) made++;
  return made;
}

const VALUE_WORDS: Record<string, string> = { title: "name", value_cents: "value", currency: "currency", owner_user_id: "owner", source: "source", next_step: "next step", next_step_on: "date of the next step" };
export async function updateLead(db: Db, accountId: string, id: string, input: LeadValues, userId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    const [current] = await tx.query("select *, next_step_on::text as next_step_on from leads where id = $1 and mail_account_id = $2 for update", [id, accountId]);
    if (!current) throw peopleGone("lead");
    const values = await cleanLead(tx, accountId, input);
    const changed = Object.keys(values).filter((key) => String(values[key] ?? "") !== String(current[key] ?? ""));
    if (changed.length === 0) return;
    await tx.query(`update leads set ${changed.map((key, i) => `${key} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [id, ...changed.map((key) => values[key])]);
    await recordPeopleEvent(tx, { accountId, contactId: current.contact_id, leadId: id, kind: "lead_changed", text: `Changed the ${changed.map((key) => VALUE_WORDS[key]).join(", ")}`, userId });
  });
}

/** Move a lead to a stage. Closing it (won or lost) ends its sequence; going back to an open stage opens it again. */
export async function moveLead(db: Db, accountId: string, id: string, input: { stageId: string; lostReasonId?: string | null; lostNote?: string | null }, userId: string | null): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [lead] = await tx.query("select l.*, s.name as stage_name from leads l join lead_stages s on s.id = l.stage_id where l.id = $1 and l.mail_account_id = $2 for update of l", [id, accountId]);
    if (!lead) throw peopleGone("lead");
    const [stage] = await tx.query<{ id: string; name: string; kind: StageKind }>("select id, name, kind from lead_stages where id = $1 and mail_account_id = $2 for share", [input.stageId, accountId]);
    if (!stage) throw new PeopleError("Choose a stage from the list.", 400, "stageId");
    let reason: { id: string; name: string } | undefined;
    if (stage.kind === "lost" && input.lostReasonId) {
      [reason] = await tx.query<{ id: string; name: string }>("select id, name from lead_lost_reasons where id = $1 and mail_account_id = $2", [input.lostReasonId, accountId]);
      if (!reason) throw new PeopleError("Choose a reason from the list.", 400, "lostReasonId");
    }
    const note = stage.kind === "lost" ? input.lostNote?.trim().slice(0, 1000) || null : null;
    if (lead.stage_id === stage.id && lead.lost_reason_id === (reason?.id ?? null) && lead.lost_note === note) return;
    const moved = lead.stage_id !== stage.id;
    await tx.query(
      "update leads set stage_id = $2, stage_since = case when $6 then now() else stage_since end, closed_at = case when $3 = 'open' then null else coalesce(case when $6 then null else closed_at end, now()) end, lost_reason_id = $4, lost_note = $5, updated_at = now() where id = $1",
      [id, stage.id, stage.kind, reason?.id ?? null, note, moved]);
    const why = reason ? `: ${reason.name}` : "";
    await recordPeopleEvent(tx, {
      accountId, contactId: lead.contact_id, leadId: id, kind: moved ? "stage" : "lead_changed", userId,
      text: moved ? `Moved from ${lead.stage_name} to ${stage.name}${why}` : `Changed why it was lost${why}`, detail: moved ? { from: lead.stage_id, to: stage.id, fromName: lead.stage_name, toName: stage.name } : {},
    });
    if (stage.kind !== "open") await stopLeadSequences(tx, accountId, id, `The lead was closed (${stage.name})`);
  });
}

async function stopLeadSequences(tx: Queryable, accountId: string, leadId: string, reason: string) {
  const rows = await tx.query<{ id: string; contact_id: string }>("update sequence_enrollments set status = 'stopped', stop_code = 'closed', reason = $2, run_at = null, ended_at = now() where lead_id = $1 and status in ('active', 'drafted', 'held') returning id, contact_id", [leadId, reason]);
  for (const row of rows) await recordPeopleEvent(tx, { accountId, contactId: row.contact_id, leadId, enrollmentId: row.id, kind: "sequence_stopped", text: `Left the sequence: ${reason}` });
}

/** Delete a lead. The person stays; a sequence that ran for the lead stops. */
export async function deleteLead(db: Db, accountId: string, id: string): Promise<void> {
  await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    if ((await tx.query("select 1 from leads where id = $1 and mail_account_id = $2 for update", [id, accountId])).length === 0) throw peopleGone("lead");
    await stopLeadSequences(tx, accountId, id, "The lead was deleted");
    await tx.query("delete from leads where id = $1", [id]);
  });
}
