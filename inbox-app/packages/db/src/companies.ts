import { randomUUID } from "node:crypto";
import { COMPANY_ROLES, runsCompany, type CompanyRole } from "@app/core";
import type { Db, Queryable } from "./db";
import { billingSetup } from "./billing/config";
import { companyLimitProblem } from "./billing/limits";
import { companyPlan } from "./billing/store";
import { dropMember } from "./team/members";
import { recordTeamEvent } from "./team/events";

/**
 * Companies: who pays, and for whom.
 *
 * A mailbox belongs to exactly one company, a person can be in several. The
 * plan is the company's (billing/index.ts). What a company does NOT decide is
 * who reads which mail: that stays with the people of each mailbox (team/),
 * and the owner of a company sees no mail of a colleague. They see that the
 * mailbox exists, who uses it and how many emails it used of the plan.
 *
 * The database keeps the two in step (migration 540): a new mailbox gets a
 * company, whoever gets a mailbox is in its company, a member taken out of
 * their last mailbox is out, and a company never stands without an owner.
 */
export const COMPANY_NAME_MAX = 80;
export type OwnCompany = { id: string; name: string; role: CompanyRole; createdAt: Date };
export type CompanyResult<T = object> = ({ ok: true } & T) | { ok: false; code: "not_found" | "not_allowed" | "invalid"; error: string };
export const companyRefused = (error: string) => ({ ok: false, code: "not_allowed", error }) as const;
export const companyInvalid = (error: string) => ({ ok: false, code: "invalid", error }) as const;
export const NO_COMPANY = { ok: false, code: "not_found", error: "That company was not found." } as const;
const NO_PERSON = { ok: false, code: "not_found", error: "That person is not in this company." } as const;
const toCompany = (row: any): OwnCompany => ({ id: row.id, name: row.name, role: row.role, createdAt: row.created_at });

const MINE = "select c.id, c.name, c.created_at, m.role from organization_members m join organizations c on c.id = m.organization_id";
export const myCompanies = async (db: Queryable, userId: string): Promise<OwnCompany[]> => (await db.query(`${MINE} where m.user_id = $1 order by m.created_at, c.id`, [userId])).map(toCompany);
/** One the person is in, or null: an id of somebody else's is as good as an invented one. */
export async function companyOf(db: Queryable, userId: string, companyId: string): Promise<OwnCompany | null> {
  const [row] = await db.query(`${MINE} where m.user_id = $1 and c.id = $2`, [userId, companyId]);
  return row ? toCompany(row) : null;
}
/** The one this browser is looking at: chosen on the Company screen, else that of the mailbox in use, else the person's first. */
export async function currentCompany(db: Queryable, session: { id: string; user: { id: string }; mailbox: { id: string } | null }): Promise<OwnCompany | null> {
  const [row] = await db.query(
    `${MINE} where m.user_id = $1 order by (c.id is not distinct from (select selected_organization_id from sessions where id = $2)) desc,
       (c.id is not distinct from (select organization_id from mail_accounts where id = $3)) desc, m.created_at, c.id limit 1`,
    [session.user.id, session.id, session.mailbox?.id ?? null],
  );
  return row ? toCompany(row) : null;
}
/** Looks at another company. Where the person has a mailbox in it, that one is opened too. */
export async function selectCompany(db: Queryable, input: { sessionId: string; userId: string; companyId: string }): Promise<boolean> {
  const rows = await db.query(
    `update sessions set selected_organization_id = $3, selected_mailbox_id = coalesce((select a.id from mail_accounts a join mailbox_members m on m.mailbox_id = a.id where a.organization_id = $3 and m.user_id = $2 order by m.is_default desc, a.created_at, a.id limit 1), selected_mailbox_id)
     where id = $1 and user_id = $2 and exists (select 1 from organization_members where organization_id = $3 and user_id = $2) returning id`,
    [input.sessionId, input.userId, input.companyId],
  );
  return rows.length > 0;
}

export type CompanyPerson = { id: string; name: string | null; email: string; role: CompanyRole; joinedAt: Date; lastSeenAt: Date | null; mailboxes: { id: string; email: string; role: string }[] };
export async function companyPeople(db: Queryable, companyId: string): Promise<CompanyPerson[]> {
  const rows = await db.query(
    `select u.id, u.name, u.email, m.role, m.created_at, (select max(s.last_used_at) from sessions s where s.user_id = u.id) as last_seen,
       coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'email', a.email, 'role', b.role) order by a.email) from mailbox_members b join mail_accounts a on a.id = b.mailbox_id where b.user_id = u.id and a.organization_id = $1), '[]') as mailboxes
     from organization_members m join users u on u.id = m.user_id where m.organization_id = $1
     order by array_position(array['owner','admin','member'], m.role), lower(coalesce(nullif(trim(u.name), ''), u.email))`,
    [companyId],
  );
  return rows.map((row) => ({ id: row.id, name: row.name, email: row.email, role: row.role, joinedAt: row.created_at, lastSeenAt: row.last_seen, mailboxes: row.mailboxes }));
}

export type CompanyMailbox = { id: string; email: string; provider: string; status: string; createdAt: Date; people: number; owner: string; aiEmails: number; assistant: number };
/** What may be known about a colleague's mailbox: that it is there, whose it is, and what it uses of the plan. Nothing about the mail in it. */
export async function companyMailboxes(db: Queryable, companyId: string): Promise<CompanyMailbox[]> {
  const month = "created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'";
  const rows = await db.query(
    `select a.id, a.email, a.provider, a.status, a.created_at, coalesce(nullif(trim(u.name), ''), u.email) as owner,
       (select count(*)::int from mailbox_members where mailbox_id = a.id) as people,
       (select count(*)::int from decisions where mail_account_id = a.id and model is not null and ${month}) as ai_emails,
       (select count(*)::int from companion_turns where mail_account_id = a.id and kind = 'chat' and ${month}) as assistant
     from mail_accounts a join users u on u.id = a.user_id where a.organization_id = $1 order by a.created_at, a.id`,
    [companyId],
  );
  return rows.map((row) => ({ id: row.id, email: row.email, provider: row.provider, status: row.status, createdAt: row.created_at, people: row.people, owner: row.owner, aiEmails: row.ai_emails, assistant: row.assistant }));
}

export type CompanyReportRow = { id: string; email: string; emails: number; sorted: number; actions: number; answers: number };
/** Figures by mailbox for the people who run the company. Counts only, so no mail is opened by it. */
export async function companyReport(db: Queryable, companyId: string, days: number): Promise<CompanyReportRow[]> {
  return db.query<CompanyReportRow>(
    `select a.id, a.email, coalesce(d.emails, 0)::int as emails, coalesce(d.sorted, 0)::int as sorted, coalesce(x.done, 0)::int as actions, coalesce(t.n, 0)::int as answers
     from mail_accounts a
     left join lateral (select count(*) as emails, count(*) filter (where rule_id is not null) as sorted from decisions where mail_account_id = a.id and created_at > now() - make_interval(days => $2)) d on true
     left join lateral (select count(*) as done from actions_log l join decisions e on e.id = l.decision_id where e.mail_account_id = a.id and l.status = 'applied' and l.applied_at > now() - make_interval(days => $2)) x on true
     left join lateral (select count(*) as n from companion_turns where mail_account_id = a.id and kind = 'chat' and created_at > now() - make_interval(days => $2)) t on true
     where a.organization_id = $1 order by emails desc, a.email`,
    [companyId, days],
  );
}

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();
const NAME_PROBLEM = `Give the company a name of up to ${COMPANY_NAME_MAX} characters.`;

export async function startCompany(db: Db, userId: string, rawName: string): Promise<CompanyResult<{ id: string }>> {
  const name = cleanName(rawName);
  if (!name || name.length > COMPANY_NAME_MAX) return companyInvalid(NAME_PROBLEM);
  return db.tx(async (tx) => {
    await tx.query("select 1 from users where id = $1 for update", [userId]);
    const own = await tx.query("select 1 from organization_members where user_id = $1 and role = 'owner'", [userId]);
    if (own.length >= 10) return companyInvalid("You can own up to 10 companies.");
    const id = `co_${randomUUID()}`;
    await tx.query("insert into organizations (id, name) values ($1, $2)", [id, name]);
    await tx.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'owner')", [id, userId]);
    return { ok: true as const, id };
  });
}

/** The people of a company, held for this transaction, so that two admins who remove each other take turns. */
async function lockCompany(tx: Queryable, companyId: string, userId: string): Promise<{ me: CompanyRole | null; roles: Map<string, CompanyRole> }> {
  await tx.query("select 1 from organizations where id = $1 for update", [companyId]);
  const rows = await tx.query<{ user_id: string; role: CompanyRole }>("select user_id, role from organization_members where organization_id = $1", [companyId]);
  const roles = new Map(rows.map((row) => [row.user_id, row.role]));
  return { me: roles.get(userId) ?? null, roles };
}
type By = { companyId: string; userId: string; name: string };

export async function renameCompany(db: Db, by: By, rawName: string): Promise<CompanyResult> {
  const name = cleanName(rawName);
  if (!name || name.length > COMPANY_NAME_MAX) return companyInvalid(NAME_PROBLEM);
  return db.tx(async (tx) => {
    const { me } = await lockCompany(tx, by.companyId, by.userId);
    if (!me) return NO_COMPANY;
    if (!runsCompany(me)) return companyRefused("Only the owner and admins can rename the company.");
    await tx.query("update organizations set name = $2 where id = $1", [by.companyId, name]);
    return { ok: true as const };
  });
}

export async function changeCompanyRole(db: Db, by: By, personId: string, role: string): Promise<CompanyResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockCompany(tx, by.companyId, by.userId);
    if (!me) return NO_COMPANY;
    const held = roles.get(personId);
    if (!held) return NO_PERSON;
    if (me !== "owner") return companyRefused("Only the owner decides who is an admin.");
    if (held === "owner") return companyRefused("The owner’s role changes only by handing the company over.");
    if (!(COMPANY_ROLES as readonly string[]).includes(role) || role === "owner") return companyInvalid("Choose admin or member.");
    await tx.query("update organization_members set role = $3 where organization_id = $1 and user_id = $2", [by.companyId, personId, role]);
    return { ok: true as const };
  });
}

/** Out of every mailbox of the company and out of the company itself. A mailbox they own stops it: that is never taken or lost on the way. */
async function takeOut(tx: Queryable, by: By, personId: string, kind: "removed" | "left"): Promise<CompanyResult> {
  const boxes = await tx.query<{ id: string; email: string; role: string }>(
    "select a.id, a.email, m.role from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where a.organization_id = $1 and m.user_id = $2 order by a.email", [by.companyId, personId]);
  const own = boxes.filter((box) => box.role === "owner");
  if (own.length) {
    const list = own.map((box) => box.email).join(", ");
    return companyInvalid(kind === "left" ? `You own ${list}. Hand it over or remove it first.` : `They own ${list}. It has to be handed over to somebody else or removed first, which only they can do.`);
  }
  for (const box of boxes) {
    await recordTeamEvent(tx, { accountId: box.id, kind, subjectId: personId, detail: { role: box.role }, actor: { userId: by.userId, name: by.name } });
    await dropMember(tx, box.id, personId);
  }
  await tx.query("delete from organization_members where organization_id = $1 and user_id = $2", [by.companyId, personId]);
  return { ok: true };
}

export async function removeFromCompany(db: Db, by: By, personId: string): Promise<CompanyResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockCompany(tx, by.companyId, by.userId);
    if (!me) return NO_COMPANY;
    const held = roles.get(personId);
    if (!held) return NO_PERSON;
    if (personId === by.userId) return companyInvalid("To go yourself, use “Leave this company”.");
    if (!runsCompany(me) || (held === "admin" && me !== "owner")) return companyRefused(held === "admin" ? "Only the owner can remove an admin." : "Only the owner and admins can remove people.");
    if (held === "owner") return companyRefused("The owner cannot be removed.");
    return takeOut(tx, by, personId, "removed");
  });
}

export async function leaveCompany(db: Db, by: By): Promise<CompanyResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockCompany(tx, by.companyId, by.userId);
    if (!me) return NO_COMPANY;
    if (me === "owner" && roles.size > 1) return companyInvalid("You own this company. Hand it over first.");
    return takeOut(tx, by, by.userId, "left");
  });
}

/** The earlier owner stays as an admin. What they paid for runs to the end of the period; the new owner buys with their own details. */
export async function transferCompany(db: Db, by: By, personId: string): Promise<CompanyResult> {
  return db.tx(async (tx) => {
    const { me, roles } = await lockCompany(tx, by.companyId, by.userId);
    if (!me) return NO_COMPANY;
    if (me !== "owner") return companyRefused("Only the owner can hand the company over.");
    if (!roles.has(personId)) return NO_PERSON;
    if (personId === by.userId) return companyInvalid("Choose somebody else.");
    await tx.query("update organization_members set role = 'admin' where organization_id = $1 and user_id = $2", [by.companyId, by.userId]);
    await tx.query("update organization_members set role = 'owner' where organization_id = $1 and user_id = $2", [by.companyId, personId]);
    await tx.query("select billing_end_for($1, $2, 'handed_over')", [by.companyId, by.userId]);
    return { ok: true as const };
  });
}

// ---- what costs money or a place --------------------------------------------

/** What one more person or mailbox would add to the bill, or null where nothing is added. */
export async function paysPerPerson(db: Queryable, companyId: string): Promise<boolean> {
  const setup = billingSetup();
  if (!setup.on) return false;
  const { plan, standing } = await companyPlan(db, companyId, setup);
  return plan.perPerson === true && standing !== "ended";
}

/** Why this person may not put one more mailbox into the company, or null. Call it in the transaction that adds it. */
export async function newMailboxProblem(tx: Queryable, input: { userId: string; companyId: string }): Promise<string | null> {
  const company = await companyOf(tx, input.userId, input.companyId);
  if (!company) return NO_COMPANY.error;
  const full = await companyLimitProblem(tx, company.id, "mailboxes");
  if (full || runsCompany(company.role)) return full;
  const setup = billingSetup();
  const { plan } = await companyPlan(tx, company.id, setup);
  if (!plan.extraMailboxPrice) return null;
  // Their first one never costs extra: it comes with them.
  const mine = await tx.query("select 1 from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where a.organization_id = $1 and m.user_id = $2", [company.id, input.userId]);
  return mine.length < (plan.mailboxesPerPerson ?? 1) ? null : `${company.name} pays extra for more than ${plan.mailboxesPerPerson} mailboxes for each person. Ask its owner or an admin to add this one.`;
}

/** Why this person may not let somebody new into the company, or null. `email`: known already, if it is somebody who is in. */
export async function newPersonProblem(tx: Queryable, input: { companyId: string; userId: string; email?: string | null }): Promise<string | null> {
  if (input.email && (await tx.query("select 1 from mailbox_members m join mail_accounts a on a.id = m.mailbox_id join users u on u.id = m.user_id where a.organization_id = $1 and lower(u.email) = lower($2)", [input.companyId, input.email])).length) return null;
  const full = await companyLimitProblem(tx, input.companyId, "people", true);
  if (full) return full;
  if (runsCompany((await companyOf(tx, input.userId, input.companyId))?.role) || !(await paysPerPerson(tx, input.companyId))) return null;
  return "Your company pays for every person, so only its owner or an admin can let in somebody new.";
}
