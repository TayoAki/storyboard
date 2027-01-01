/**
 * Plans, what each allows, and how a mailbox stands against them. This is the
 * one definition: the public pricing page, the billing screens and the checks
 * on the server all read the same configured list through parsePlans().
 *
 * There are no prices and no plans in the code. Whoever runs the app writes
 * them in SITE_PLANS_JSON (see .env.example).
 */

/** What a plan can limit. Every one is counted per mailbox. */
export const LIMIT_KEYS = ["people", "aiEmailsPerMonth", "apiKeys", "webhooks", "apps"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
/** A missing entry means "no limit". */
export type PlanLimits = Partial<Record<LimitKey, number>>;

export type BillingPlan = {
  id: string;
  name: string;
  /** Exactly as the operator wrote it. What is charged is Stripe's price, which the purchase screens read from Stripe. */
  price: string;
  period?: string;
  summary?: string;
  includes: string[];
  /** The Stripe price that is charged. Without one the plan cannot be bought in the app. */
  stripePrice: string | null;
  /** What a mailbox is on when nobody pays for it. */
  isDefault: boolean;
  limits: PlanLimits;
};

/** `over` says what happens at the limit. None of these ever loses mail or stops something that was already set up. */
export const LIMIT_WORDS: Record<LimitKey, { label: string; one: string; many: string; over: string }> = {
  people: { label: "People in the team", one: "person", many: "people", over: "Nobody new can join. Everyone who is already in the team stays." },
  aiEmailsPerMonth: { label: "Emails read by the AI this month", one: "email read by the AI a month", many: "emails read by the AI a month", over: "Mail keeps arriving and stays in your mailbox. Rules with fixed conditions keep working. Emails that need the AI are left untouched and marked as not checked, until the month ends or the plan changes." },
  apiKeys: { label: "API keys", one: "API key", many: "API keys", over: "No new key can be made. The keys you have keep working." },
  webhooks: { label: "Webhooks", one: "webhook", many: "webhooks", over: "No new webhook can be added. The ones you have keep running." },
  apps: { label: "Connected apps", one: "connected app", many: "connected apps", over: "No new app can be connected. The ones you have keep working." },
};

export const SELF_HOSTED: BillingPlan = {
  id: "self-hosted", name: "Self-hosted", price: "", includes: [], stripePrice: null, isDefault: true, limits: {},
  summary: "This installation does not sell plans. Everything is included and nothing is limited.",
};

const MAX_PLANS = 6;
type Raw = Record<string, unknown>;
class Unreadable extends Error {}

function text(raw: Raw, key: string, where: string, max: number, required = false): string | undefined {
  const value = raw[key];
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw new Unreadable(`${where}: "${key}" must be text`);
  const clean = value.trim();
  if ((required && !clean) || clean.length > max) throw new Unreadable(`${where}: "${key}" must have ${required ? "1 to" : "at most"} ${max} characters`);
  return clean;
}

function readLimits(value: unknown, where: string): PlanLimits {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Unreadable(`${where}: "limits" must be an object`);
  const limits: PlanLimits = {};
  for (const [key, amount] of Object.entries(value)) {
    // A misspelt limit would silently be no limit at all, so it is an error.
    if (!(LIMIT_KEYS as readonly string[]).includes(key)) throw new Unreadable(`${where}: there is no limit called "${key}"`);
    // Whoever has the mailbox is always one of its people.
    const least = key === "people" ? 1 : 0;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < least) throw new Unreadable(`${where}: the limit "${key}" must be a whole number from ${least}`);
    limits[key as LimitKey] = amount;
  }
  return limits;
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function readPlan(raw: unknown, index: number): BillingPlan {
  const where = `plan ${index + 1}`;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Unreadable(`${where} is not an object`);
  const plan = raw as Raw;
  const name = text(plan, "name", where, 40, true)!;
  const includes = plan.includes ?? [];
  if (!Array.isArray(includes) || includes.length > 12 || includes.some((line) => typeof line !== "string" || !line.trim() || line.trim().length > 120)) throw new Unreadable(`${where}: "includes" must be a list of at most 12 short texts`);
  const id = text(plan, "id", where, 40) || slug(name);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Unreadable(`${where}: give it an "id" of small letters, digits and dashes`);
  const stripePrice = text(plan, "stripePrice", where, 200) || null;
  if (stripePrice && !/^price_[A-Za-z0-9_]+$/.test(stripePrice)) throw new Unreadable(`${where}: "stripePrice" must be the id of a Stripe price, which starts with price_`);
  if (plan.default !== undefined && typeof plan.default !== "boolean") throw new Unreadable(`${where}: "default" must be true or false`);
  const period = text(plan, "period", where, 40);
  const summary = text(plan, "summary", where, 200);
  return {
    id, name, price: text(plan, "price", where, 40, true)!, ...(period !== undefined ? { period } : {}), ...(summary !== undefined ? { summary } : {}),
    includes: (includes as string[]).map((line) => line.trim()), stripePrice, isDefault: plan.default === true, limits: readLimits(plan.limits, where),
  };
}

/** The configured plans. Anything unreadable gives none, with the reason, rather than some that may be wrong. */
export function parsePlans(json: string | undefined): { plans: BillingPlan[]; problem: string | null } {
  if (!json?.trim()) return { plans: [], problem: null };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { plans: [], problem: "it is not JSON" };
  }
  try {
    if (!Array.isArray(raw) || raw.length > MAX_PLANS) throw new Unreadable(`it must be a list of at most ${MAX_PLANS} plans`);
    const plans = raw.map(readPlan);
    if (new Set(plans.map((plan) => plan.id)).size !== plans.length) throw new Unreadable("two plans have the same id");
    const prices = plans.flatMap((plan) => plan.stripePrice ?? []);
    if (new Set(prices).size !== prices.length) throw new Unreadable("two plans have the same Stripe price");
    return { plans, problem: null };
  } catch (error) {
    if (error instanceof Unreadable) return { plans: [], problem: error.message };
    throw error;
  }
}

/** Why the configured plans cannot be sold, or null. A mailbox nobody pays for needs a plan to be on. */
export function plansProblem(plans: BillingPlan[]): string | null {
  const defaults = plans.filter((plan) => plan.isDefault);
  if (defaults.length !== 1) return "exactly one plan must have \"default\": true, for mailboxes nobody pays for";
  if (defaults[0]!.stripePrice) return "the default plan must not have a stripePrice";
  if (!plans.some((plan) => plan.stripePrice)) return "no plan has a stripePrice";
  return null;
}

const count = (n: number) => n.toLocaleString("en");
/** A plan's limits as lines to read, in a fixed order. */
export const limitLines = (limits: PlanLimits): string[] =>
  LIMIT_KEYS.map((key) => {
    const limit = limits[key];
    if (limit === undefined) return `${LIMIT_WORDS[key].many.replace(/^./, (letter) => letter.toUpperCase())}: no limit`;
    return limit === 0 ? `No ${LIMIT_WORDS[key].many}` : `Up to ${count(limit)} ${limit === 1 ? LIMIT_WORDS[key].one : LIMIT_WORDS[key].many}`;
  });

// ---- usage against limits --------------------------------------------------

/** From this share of a limit on, the screens warn. */
export const WARN_AT = 0.8;
export type UsageLevel = "unlimited" | "fine" | "near" | "reached";
export type LimitUse = { key: LimitKey; used: number; limit: number | null; level: UsageLevel };

export function usageLevel(used: number, limit: number | null | undefined): UsageLevel {
  if (limit === null || limit === undefined) return "unlimited";
  if (used >= limit) return "reached";
  return used >= limit * WARN_AT ? "near" : "fine";
}
export const limitUses = (limits: PlanLimits, used: Record<LimitKey, number>): LimitUse[] =>
  LIMIT_KEYS.map((key) => ({ key, used: used[key], limit: limits[key] ?? null, level: usageLevel(used[key], limits[key]) }));

/** Uses that a plan with these limits would not have room for. Only what is above the limit counts: standing exactly at it is allowed. */
export const overAfterChange = (limits: PlanLimits, used: Record<LimitKey, number>): LimitUse[] => limitUses(limits, used).filter((use) => use.limit !== null && use.used > use.limit);

// ---- what a subscription entitles to ---------------------------------------

/** How long a mailbox keeps its paid plan after a payment first failed. */
export const GRACE_DAYS = 14;
export type SubscriptionStanding = "paid" | "grace" | "ended";

/** Stripe's status, turned into whether the mailbox has its paid plan now. A status this app does not know is not treated as paid. */
export function subscriptionStanding(subscription: { status: string; pastDueSince: Date | null }, now = new Date()): SubscriptionStanding {
  if (subscription.status === "active" || subscription.status === "trialing") return "paid";
  if (subscription.status === "past_due" && now < graceEnds(subscription.pastDueSince ?? now)) return "grace";
  return "ended";
}
export const graceEnds = (since: Date) => new Date(since.getTime() + GRACE_DAYS * 86_400_000);

/** Stripe may still collect money for a subscription in these states. */
export const mayStillCharge = (status: string) => !["canceled", "incomplete_expired"].includes(status);

// ---- amounts from Stripe ---------------------------------------------------

/** Currencies Stripe counts in whole units (docs.stripe.com/currencies). ISK and UGX have no smaller unit either, but Stripe still counts them in hundredths. */
const WHOLE_UNITS = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF"]);
/** An amount as Stripe gives it (in the currency's smallest unit) as text, for example "EUR 12.00". */
export function moneyText(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  const digits = WHOLE_UNITS.has(code) ? 0 : 2;
  const value = (Math.abs(amount) / 10 ** digits).toLocaleString("en", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${amount < 0 ? "-" : ""}${code} ${value}`;
}
export const everyText = (interval: string, times: number) => (times === 1 ? `every ${interval}` : `every ${times} ${interval}s`);
