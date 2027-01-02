/**
 * Plans, what each allows, and how a company stands against them. This is the
 * one definition: the public pricing page, the billing screens and the checks
 * on the server all read the same configured list through parsePlans().
 *
 * There are no prices and no plans in the code. Whoever runs the app writes
 * them in SITE_PLANS_JSON (see .env.example).
 */

/** What a plan can limit. Every one is counted for the whole company. */
export const LIMIT_KEYS = ["people", "mailboxes", "aiEmailsPerMonth", "assistantPerMonth", "apps", "apiKeys", "webhooks"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
/** A missing entry means "no limit". */
export type PlanLimits = Partial<Record<LimitKey, number>>;
/** Used up by working, not by setting something up. On a plan paid per person each person brings their own share. */
const MONTHLY: readonly LimitKey[] = ["aiEmailsPerMonth", "assistantPerMonth"];

/** What a plan can have or not have. A plan that lists none has them all. */
export const FEATURE_KEYS = ["recorder", "notetaker", "voice", "digests", "chat", "filing", "companyReports"] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
/** `without` ends the sentence "Your plan does not include …"; `stays` says what is not taken away. */
export const FEATURE_WORDS: Record<FeatureKey, { label: string; without: string; what: string; stays: string }> = {
  recorder: { label: "Meeting notes", without: "meeting notes", what: "Record a call or a conversation and get the notes, the decisions and who does what.", stays: "Notes you have already stay where they are." },
  notetaker: { label: "A notetaker that joins calls", without: "the notetaker", what: "It goes to your video calls by itself and writes the notes, also when you have no computer at hand.", stays: "You can go on recording calls yourself, if your plan has meeting notes." },
  voice: { label: "Talking to the app", without: "talking to the app", what: "Ask the assistant, answer and write by speaking.", stays: "Everything works with the keyboard as before." },
  digests: { label: "Email digests", without: "email digests", what: "One email that sums up what came in, as often as you like.", stays: "Digests you have set up are kept, and go out again with a plan that has them." },
  chat: { label: "Slack, Teams and Telegram", without: "Slack, Teams and Telegram", what: "Hear about what matters in your chat, approve from there, and ask the assistant there.", stays: "Channels you have connected are kept. Nothing is sent to them until the plan has them again." },
  filing: { label: "Filing into projects and your drive", without: "filing into projects and drives", what: "New mail goes to the project it belongs to, and its attachments to the right folder of your Google Drive or OneDrive.", stays: "What has been filed stays where it is." },
  companyReports: { label: "Company reports", without: "company reports", what: "How much mail the whole company gets and how much of it is taken care of, mailbox by mailbox.", stays: "Each mailbox keeps its own analytics." },
};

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
  /** What a company is on when nobody pays. */
  isDefault: boolean;
  limits: PlanLimits;
  /** Charged once for every person who works in one of the company's mailboxes, instead of once for the company. */
  perPerson?: boolean;
  /** How many mailboxes each person brings. Only with perPerson. */
  mailboxesPerPerson?: number;
  /** The Stripe price for each mailbox above that, and how the operator writes it. Without one there can be no more than are included. */
  extraMailboxPrice?: string;
  extraMailboxText?: string;
  /** Free days before the first payment, once for each company. */
  trialDays?: number;
  /** Missing: everything. */
  features?: FeatureKey[];
};

/** `over` says what happens at the limit. None of these ever loses mail or stops something that was already set up. */
export const LIMIT_WORDS: Record<LimitKey, { label: string; one: string; many: string; over: string }> = {
  people: { label: "People", one: "person", many: "people", over: "Nobody new can join. Everyone who is in already stays." },
  aiEmailsPerMonth: { label: "Emails read by the AI this month", one: "email read by the AI a month", many: "emails read by the AI a month", over: "Mail keeps arriving and stays in your mailbox. Rules with fixed conditions keep working. Emails that need the AI are left untouched and marked as not checked, until the month ends or the plan changes." },
  mailboxes: { label: "Mailboxes", one: "mailbox", many: "mailboxes", over: "No more mailboxes can be added. The ones you have keep working." },
  assistantPerMonth: { label: "Answers by the assistant this month", one: "answer by the assistant a month", many: "answers by the assistant a month", over: "The assistant answers again next month, or as soon as the plan changes. Rules, drafts and everything else go on." },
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

function amount(raw: Raw, key: string, where: string, least: number, most: number): number | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least || value > most) throw new Unreadable(`${where}: "${key}" must be a whole number from ${least} to ${most}`);
  return value;
}
function priceId(raw: Raw, key: string, where: string): string | null {
  const value = text(raw, key, where, 200) || null;
  if (value && !/^price_[A-Za-z0-9_]+$/.test(value)) throw new Unreadable(`${where}: "${key}" must be the id of a Stripe price, which starts with price_`);
  return value;
}
/** What came with selling to companies. Only what was written is there, so an older configuration reads exactly as before. */
function readCompanyParts(plan: Raw, where: string): Pick<BillingPlan, "perPerson" | "mailboxesPerPerson" | "extraMailboxPrice" | "extraMailboxText" | "trialDays" | "features"> {
  if (plan.perPerson !== undefined && typeof plan.perPerson !== "boolean") throw new Unreadable(`${where}: "perPerson" must be true or false`);
  const mailboxesPerPerson = amount(plan, "mailboxesPerPerson", where, 1, 100);
  const extraMailboxPrice = priceId(plan, "extraMailboxPrice", where);
  const extraMailboxText = text(plan, "extraMailboxText", where, 40);
  if ((mailboxesPerPerson !== undefined || extraMailboxPrice) && !plan.perPerson) throw new Unreadable(`${where}: "mailboxesPerPerson" and "extraMailboxPrice" need "perPerson": true`);
  if (extraMailboxPrice && mailboxesPerPerson === undefined) throw new Unreadable(`${where}: "extraMailboxPrice" needs "mailboxesPerPerson"`);
  if (extraMailboxPrice && !extraMailboxText) throw new Unreadable(`${where}: "extraMailboxPrice" needs "extraMailboxText", so that people can read what it costs`);
  const trialDays = amount(plan, "trialDays", where, 1, 90);
  const features = plan.features;
  if (features !== undefined) {
    if (!Array.isArray(features)) throw new Unreadable(`${where}: "features" must be a list`);
    const unknown = features.find((key) => !(FEATURE_KEYS as readonly unknown[]).includes(key));
    if (unknown !== undefined) throw new Unreadable(`${where}: there is no feature called "${String(unknown)}"`);
  }
  return {
    ...(plan.perPerson ? { perPerson: true } : {}), ...(mailboxesPerPerson !== undefined ? { mailboxesPerPerson } : {}), ...(extraMailboxPrice ? { extraMailboxPrice, extraMailboxText } : {}),
    ...(trialDays !== undefined ? { trialDays } : {}), ...(features !== undefined ? { features: FEATURE_KEYS.filter((key) => (features as unknown[]).includes(key)) } : {}),
  };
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
  const stripePrice = priceId(plan, "stripePrice", where);
  if (plan.default !== undefined && typeof plan.default !== "boolean") throw new Unreadable(`${where}: "default" must be true or false`);
  const period = text(plan, "period", where, 40);
  const summary = text(plan, "summary", where, 200);
  return {
    id, name, price: text(plan, "price", where, 40, true)!, ...(period !== undefined ? { period } : {}), ...(summary !== undefined ? { summary } : {}),
    includes: (includes as string[]).map((line) => line.trim()), stripePrice, isDefault: plan.default === true, limits: readLimits(plan.limits, where), ...readCompanyParts(plan, where),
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
    const prices = plans.flatMap((plan) => [plan.stripePrice, plan.extraMailboxPrice].filter(Boolean));
    if (new Set(prices).size !== prices.length) throw new Unreadable("two plans have the same Stripe price");
    return { plans, problem: null };
  } catch (error) {
    if (error instanceof Unreadable) return { plans: [], problem: error.message };
    throw error;
  }
}

/** Why the configured plans cannot be sold, or null. A company nobody pays for needs a plan to be on. */
export function plansProblem(plans: BillingPlan[]): string | null {
  const defaults = plans.filter((plan) => plan.isDefault);
  if (defaults.length !== 1) return "exactly one plan must have \"default\": true, for companies nobody pays for";
  if (defaults[0]!.stripePrice) return "the default plan must not have a stripePrice";
  if (defaults[0]!.perPerson || defaults[0]!.trialDays) return "the default plan is not paid for, so it can have no perPerson and no trialDays";
  if (!plans.some((plan) => plan.stripePrice)) return "no plan has a stripePrice";
  return null;
}

const count = (n: number) => n.toLocaleString("en");
/** A plan's limits as lines to read, in a fixed order. */
export const limitLines = (limits: PlanLimits, plan: Pick<BillingPlan, "perPerson" | "mailboxesPerPerson" | "extraMailboxText"> = {}): string[] =>
  LIMIT_KEYS.map((key) => {
    if (key === "mailboxes" && plan.mailboxesPerPerson) return `${count(plan.mailboxesPerPerson)} ${plan.mailboxesPerPerson === 1 ? "mailbox" : "mailboxes"} for each person${plan.extraMailboxText ? `, then ${plan.extraMailboxText} for each one more` : ""}`;
    const limit = limits[key];
    const words = LIMIT_WORDS[key];
    if (limit === undefined) return `${words.many.replace(/^./, (letter) => letter.toUpperCase())}: no limit`;
    return limit === 0 ? `No ${words.many}` : `Up to ${count(limit)} ${limit === 1 ? words.one : words.many}${plan.perPerson && MONTHLY.includes(key) ? " for each person" : ""}`;
  });

/** Everything a plan gives, as a list with ticks: the operator's own lines, its numbers, and the features it has where it names them. What it does not give, and that a plan paid per person takes any number of people, is no tick. */
export const planLines = (plan: BillingPlan): string[] => [
  ...plan.includes,
  ...limitLines(plan.limits, plan).filter((_, index) => plan.limits[LIMIT_KEYS[index]!] !== 0 && !(plan.perPerson && LIMIT_KEYS[index] === "people" && plan.limits.people === undefined)),
  ...(plan.features ?? []).map((key) => FEATURE_WORDS[key].label),
];

// ---- people, mailboxes and features ----------------------------------------

/** People who work in at least one mailbox of the company, and its mailboxes. */
export type Seats = { people: number; mailboxes: number };
/** How many of each thing Stripe charges for. */
export function seatQuantities(plan: Pick<BillingPlan, "perPerson" | "mailboxesPerPerson" | "extraMailboxPrice">, seats: Seats): { people: number; extraMailboxes: number } {
  const people = plan.perPerson ? Math.max(1, seats.people) : 1;
  return { people, extraMailboxes: plan.extraMailboxPrice ? Math.max(0, seats.mailboxes - people * (plan.mailboxesPerPerson ?? 1)) : 0 };
}
/** What the plan allows a company of this size. */
export function limitsFor(plan: BillingPlan, seats: Seats): PlanLimits {
  if (!plan.perPerson) return plan.limits;
  const people = Math.max(1, seats.people);
  const limits = { ...plan.limits };
  for (const key of MONTHLY) if (limits[key] !== undefined) limits[key] = limits[key] * people;
  if (plan.mailboxesPerPerson && !plan.extraMailboxPrice) limits.mailboxes = Math.min(limits.mailboxes ?? Infinity, plan.mailboxesPerPerson * people);
  return limits;
}
export const planHas = (plan: Pick<BillingPlan, "features">, feature: FeatureKey): boolean => !plan.features || plan.features.includes(feature);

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

/** How long a company keeps its paid plan after a payment first failed. */
export const GRACE_DAYS = 14;
export type SubscriptionStanding = "paid" | "grace" | "ended";

/** Stripe's status, turned into whether the company has its paid plan now. A status this app does not know is not treated as paid. */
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
