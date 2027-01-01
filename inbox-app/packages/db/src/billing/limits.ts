import { FEATURE_WORDS, LIMIT_KEYS, limitsFor, limitUses, LIMIT_WORDS, planHas, usageLevel, type FeatureKey, type LimitKey, type LimitUse, type Seats } from "@app/core";
import type { Queryable } from "../db";
import { billingSetup } from "./config";
import { companySeats } from "./seats";
import { companyOfMailbox, companyPlan, mailboxPlan, type CompanyPlan } from "./store";

/**
 * What a company uses of what its plan allows, over all its mailboxes, and the
 * checks made where something is added. A limit only ever refuses something
 * new. Nothing that exists is switched off, no mail is lost, and nothing that
 * is queued, waiting or being undone, exported, rejected or left behind asks
 * here.
 */
const MONTH = "created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'";
const HERE = "mail_account_id in (select id from mail_accounts where organization_id = $1)";
const COUNT: Record<LimitKey, string> = {
  people: "select count(distinct m.user_id)::int as n from mailbox_members m join mail_accounts a on a.id = m.mailbox_id where a.organization_id = $1",
  mailboxes: "select count(*)::int as n from mail_accounts where organization_id = $1",
  aiEmailsPerMonth: `select count(*)::int as n from decisions where ${HERE} and model is not null and ${MONTH}`,
  assistantPerMonth: `select count(*)::int as n from companion_turns where ${HERE} and kind = 'chat' and ${MONTH}`,
  apiKeys: `select count(*)::int as n from api_keys where ${HERE} and revoked_at is null and (expires_at is null or expires_at > now())`,
  webhooks: `select count(*)::int as n from webhooks where ${HERE}`,
  apps: `select count(*)::int as n from tool_connections where ${HERE} and app is not null`,
};
const used = async (db: Queryable, companyId: string, key: LimitKey) => (await db.query<{ n: number }>(COUNT[key], [companyId]))[0]!.n;

export async function companyUsage(db: Queryable, companyId: string): Promise<Record<LimitKey, number>> {
  return Object.fromEntries(await Promise.all(LIMIT_KEYS.map(async (key) => [key, await used(db, companyId, key)]))) as Record<LimitKey, number>;
}

export type PlanStatus = CompanyPlan & { uses: LimitUse[]; seats: Seats };
export async function companyPlanStatus(db: Queryable, companyId: string, now = new Date()): Promise<PlanStatus> {
  const [current, seats, usage] = await Promise.all([companyPlan(db, companyId, billingSetup(), now), companySeats(db, companyId), companyUsage(db, companyId)]);
  return { ...current, seats, uses: limitUses(limitsFor(current.plan, seats), usage) };
}
/** The same, for the company of a mailbox. */
export const planStatus = async (db: Queryable, mailboxId: string, now = new Date()): Promise<PlanStatus> => companyPlanStatus(db, (await companyOfMailbox(db, mailboxId)) ?? "", now);

/** The first day of next month in UTC, when the monthly counts start again. */
export const usageResetsAt = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

const OTHER_PLAN = "The owner or an admin of the company can choose another plan on the Plan and billing screen.";

/** Invitations that are still open, into the company or one of its mailboxes. Each has promised a place. */
async function openInvitations(db: Queryable, companyId: string): Promise<number> {
  const [row] = await db.query<{ n: number }>(
    `select ((select count(*) from team_invitations where ${HERE} and accepted_at is null and revoked_at is null and expires_at > now())
           + (select count(*) from organization_invitations where organization_id = $1 and accepted_at is null and revoked_at is null and expires_at > now()))::int as n`,
    [companyId],
  );
  return row!.n;
}

/**
 * Why one more may not be added, or null. Call it in the transaction that
 * adds it: the company's row is held, so two requests cannot both take the
 * last place. `promising`: count places promised to open invitations as taken.
 */
export async function companyLimitProblem(tx: Queryable, companyId: string, key: LimitKey, promising = false): Promise<string | null> {
  const setup = billingSetup();
  if (!setup.on) return null;
  const { plan } = await companyPlan(tx, companyId, setup);
  if (plan.limits[key] === undefined && !(key === "mailboxes" && plan.mailboxesPerPerson && !plan.extraMailboxPrice)) return null;
  await tx.query("select 1 from organizations where id = $1 for update", [companyId]);
  const limit = limitsFor(plan, await companySeats(tx, companyId))[key]!;
  const waiting = promising ? await openInvitations(tx, companyId) : 0;
  if ((await used(tx, companyId, key)) + waiting < limit) return null;
  const words = LIMIT_WORDS[key];
  return `Your plan, ${plan.name}, allows ${limit === 0 ? `no ${words.many}` : `${limit.toLocaleString("en")} ${limit === 1 ? words.one : words.many}`}${waiting ? ", open invitations included" : ""}. ${OTHER_PLAN}`;
}
export async function planLimitProblem(tx: Queryable, mailboxId: string, key: LimitKey, promising = false): Promise<string | null> {
  if (!billingSetup().on) return null;
  const companyId = await companyOfMailbox(tx, mailboxId);
  return companyId ? companyLimitProblem(tx, companyId, key, promising) : null;
}

async function usedUp(db: Queryable, mailboxId: string, key: LimitKey): Promise<boolean> {
  const setup = billingSetup();
  if (!setup.on) return false;
  const companyId = await companyOfMailbox(db, mailboxId);
  if (!companyId) return false;
  const { plan } = await companyPlan(db, companyId, setup);
  if (plan.limits[key] === undefined) return false;
  return usageLevel(await used(db, companyId, key), limitsFor(plan, await companySeats(db, companyId))[key]) === "reached";
}
/** True when the month's emails for the AI are used up. The worker then treats new mail as it does when the daily AI budget is spent: fixed rules go on, the rest is marked as not checked. */
export const aiLimitReached = (db: Queryable, mailboxId: string) => usedUp(db, mailboxId, "aiEmailsPerMonth");
/** Why the assistant does not answer any more this month, or null. */
export const assistantLimitProblem = async (db: Queryable, mailboxId: string): Promise<string | null> =>
  (await usedUp(db, mailboxId, "assistantPerMonth")) ? `This month’s answers by the assistant are used up on your plan. They start again on ${usageResetsAt().toLocaleDateString("en", { day: "numeric", month: "long", timeZone: "UTC" })}. ${OTHER_PLAN}` : null;

/** Whether the plan of a mailbox has a feature. Without plans for sale everything is there. */
export async function mailboxHas(db: Queryable, mailboxId: string, feature: FeatureKey): Promise<boolean> {
  const setup = billingSetup();
  return !setup.on || planHas((await mailboxPlan(db, mailboxId, setup)).plan, feature);
}
export const featureProblem = async (db: Queryable, mailboxId: string, feature: FeatureKey): Promise<string | null> =>
  (await mailboxHas(db, mailboxId, feature)) ? null : `Your plan does not include ${FEATURE_WORDS[feature].without}. ${OTHER_PLAN}`;

/** For the number beside the screen's name: limits that are near or reached, and a payment that failed. */
export async function countPlanProblems(db: Queryable, mailboxId: string): Promise<number> {
  if (!billingSetup().on) return 0;
  const status = await planStatus(db, mailboxId);
  // One person on a plan for one person, or as many mailboxes as there are places, is how it should be, not a problem.
  const tight = status.uses.filter((use) => (use.level === "near" || use.level === "reached") && !((use.key === "people" || use.key === "mailboxes") && use.used <= (use.limit ?? 0)) && use.limit !== 0);
  return tight.length + (status.subscription && status.standing !== "paid" ? 1 : 0);
}
