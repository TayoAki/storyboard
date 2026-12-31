import { parsePlans, plansProblem, SELF_HOSTED, type BillingPlan } from "@app/core";

/**
 * Whether this installation sells plans. It does only when everything needed
 * is there; with anything missing nobody can buy, nothing is limited, and
 * everyone is on the self-hosted plan. Half a configuration must not lock
 * people out or take money it cannot account for.
 */
type Env = Record<string, string | undefined>;

export type BillingSetup =
  | { on: false; /** What is missing, for the operator's log. Null when nobody tried to set it up. */ problem: string | null; plans: BillingPlan[] }
  | { on: true; plans: BillingPlan[]; defaultPlan: BillingPlan; secretKey: string; webhookSecret: string; origin: string; automaticTax: boolean; apiBase: string };

const STRIPE_API = "https://api.stripe.com";

/** Where Stripe is. Outside production a stand-in on this same computer may take its place, so the screens can be tried without an account. */
export function stripeApiBase(env: Env = process.env): string {
  if (!env.STRIPE_API_BASE || env.NODE_ENV === "production") return STRIPE_API;
  return /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.STRIPE_API_BASE) ? env.STRIPE_API_BASE : STRIPE_API;
}

function originOf(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

let logged: string | null = null;

export function billingSetup(env: Env = process.env): BillingSetup {
  const { plans, problem: unreadable } = parsePlans(env.SITE_PLANS_JSON);
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim();
  const origin = originOf(env.APP_URL);
  if (!secretKey && !webhookSecret) return { on: false, problem: null, plans };
  const problem = !secretKey ? "STRIPE_SECRET_KEY is missing"
    : !webhookSecret ? "STRIPE_WEBHOOK_SECRET is missing"
    : !origin ? "APP_URL is missing, and Stripe has to send people back to it"
    : unreadable ? `SITE_PLANS_JSON cannot be used: ${unreadable}`
    : !plans.length ? "SITE_PLANS_JSON is empty"
    : plansProblem(plans);
  if (problem) {
    if (logged !== problem) console.error(`[billing] Nobody can buy a plan: ${problem}. Everyone is on the self-hosted plan without limits.`);
    logged = problem;
    return { on: false, problem, plans };
  }
  return {
    on: true, plans, defaultPlan: plans.find((plan) => plan.isDefault)!, secretKey: secretKey!, webhookSecret: webhookSecret!, origin: origin!,
    automaticTax: env.STRIPE_AUTOMATIC_TAX === "1", apiBase: stripeApiBase(env),
  };
}

export type StripeAccess = { secretKey: string; apiBase: string };
/** The key alone is enough to end a subscription. That has to work even when the plans cannot be read. */
export function stripeAccess(env: Env = process.env): StripeAccess | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  return secretKey ? { secretKey, apiBase: stripeApiBase(env) } : null;
}

/** Never null: without billing it is the self-hosted plan, which limits nothing. */
export const basePlan = (setup: BillingSetup): BillingPlan => (setup.on ? setup.defaultPlan : SELF_HOSTED);
/** Money is only pretended to move with a test key of Stripe. The screens say so. */
export const testMode = (setup: BillingSetup): boolean => setup.on && /^(sk|rk)_test_/.test(setup.secretKey);
