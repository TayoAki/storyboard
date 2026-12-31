import { limitUses, LIMIT_WORDS, usageLevel, type LimitKey, type LimitUse } from "@app/core";
import type { Queryable } from "../db";
import { billingSetup } from "./config";
import { mailboxPlan, type MailboxPlan } from "./store";

/**
 * What a mailbox uses of what its plan allows, and the checks made where
 * something is added. A limit only ever refuses something new. Nothing that
 * exists is switched off, no mail is lost, and nothing that is queued,
 * waiting or being undone, exported, rejected or left behind asks here.
 */
const COUNT: Record<LimitKey, string> = {
  people: "select count(*)::int as n from mailbox_members where mailbox_id = $1",
  aiEmailsPerMonth: "select count(*)::int as n from decisions where mail_account_id = $1 and model is not null and created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'",
  apiKeys: "select count(*)::int as n from api_keys where mail_account_id = $1 and revoked_at is null and (expires_at is null or expires_at > now())",
  webhooks: "select count(*)::int as n from webhooks where mail_account_id = $1",
};
const used = async (db: Queryable, mailboxId: string, key: LimitKey) => (await db.query<{ n: number }>(COUNT[key], [mailboxId]))[0]!.n;

export async function planUsage(db: Queryable, mailboxId: string): Promise<Record<LimitKey, number>> {
  const [people, aiEmailsPerMonth, apiKeys, webhooks] = await Promise.all([used(db, mailboxId, "people"), used(db, mailboxId, "aiEmailsPerMonth"), used(db, mailboxId, "apiKeys"), used(db, mailboxId, "webhooks")]);
  return { people, aiEmailsPerMonth, apiKeys, webhooks };
}

export async function planStatus(db: Queryable, mailboxId: string, now = new Date()): Promise<MailboxPlan & { uses: LimitUse[] }> {
  const current = await mailboxPlan(db, mailboxId, billingSetup(), now);
  return { ...current, uses: limitUses(current.plan.limits, await planUsage(db, mailboxId)) };
}

/** The first day of next month in UTC, when the monthly count starts again. */
export const usageResetsAt = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

/**
 * Why one more may not be added, or null. Call it in the transaction that
 * adds it: the mailbox's row is held, so two requests cannot both take the
 * last place. `waiting`: places promised already, such as open invitations.
 */
export async function planLimitProblem(tx: Queryable, mailboxId: string, key: LimitKey, waiting = 0): Promise<string | null> {
  const setup = billingSetup();
  if (!setup.on) return null;
  const { plan } = await mailboxPlan(tx, mailboxId, setup);
  const limit = plan.limits[key];
  if (limit === undefined) return null;
  await tx.query("select 1 from mail_accounts where id = $1 for update", [mailboxId]);
  if ((await used(tx, mailboxId, key)) + waiting < limit) return null;
  const words = LIMIT_WORDS[key];
  return `The plan of this mailbox, ${plan.name}, allows ${limit === 0 ? `no ${words.many}` : `${limit.toLocaleString("en")} ${limit === 1 ? words.one : words.many}`}${waiting ? ", open invitations included" : ""}. An owner or admin can choose another plan on the Plan and billing screen.`;
}

/** True when the month's emails for the AI are used up. The worker then treats new mail as it does when the daily AI budget is spent: fixed rules go on, the rest is marked as not checked. */
export async function aiLimitReached(db: Queryable, mailboxId: string): Promise<boolean> {
  const setup = billingSetup();
  if (!setup.on) return false;
  const limit = (await mailboxPlan(db, mailboxId, setup)).plan.limits.aiEmailsPerMonth;
  return limit !== undefined && usageLevel(await used(db, mailboxId, "aiEmailsPerMonth"), limit) === "reached";
}

/** For the number beside the screen's name: limits that are near or reached, and a payment that failed. */
export async function countPlanProblems(db: Queryable, mailboxId: string): Promise<number> {
  if (!billingSetup().on) return 0;
  const status = await planStatus(db, mailboxId);
  // One person on a plan for one person is how it should be, not a problem.
  const tight = status.uses.filter((use) => (use.level === "near" || use.level === "reached") && !(use.key === "people" && use.used === 1) && use.limit !== 0);
  return tight.length + (status.subscription && status.standing !== "paid" ? 1 : 0);
}
