import { planLines, parsePlans, type BillingPlan } from "@app/core";
import { billingSetup } from "@app/db";
import type { Metadata } from "next";
import { z } from "zod";
import { appOriginFromEnv } from "@/lib/auth/policy";

type Env = Record<string, string | undefined>;

/** The working name. Change it here and in the app's shell together. */
export const SITE_NAME = "Inbox app";

/** Search engines are let in only once the operator has set a public address (APP_URL). A private installation stays out of search results. */
export const siteOrigin = (env: Env = process.env) => appOriginFromEnv(env);

/** Where people can write to whoever runs this site, from SITE_CONTACT_EMAIL. Null when unset or not an address: the page then says so. */
export function contactEmail(env: Env = process.env): string | null {
  const parsed = z.email().max(254).safeParse(env.SITE_CONTACT_EMAIL?.trim());
  return parsed.success ? parsed.data : null;
}

export type SitePlan = Pick<BillingPlan, "name" | "price" | "period" | "summary" | "includes">;

/** Plans to show on the pricing page: the same SITE_PLANS_JSON the app sells from (packages/core/src/plans.ts). Anything unreadable shows no plans rather than wrong ones. */
export function sitePlans(env: Env = process.env): SitePlan[] {
  const { plans, problem } = parsePlans(env.SITE_PLANS_JSON);
  if (problem) console.error(`[site] SITE_PLANS_JSON cannot be used, so no plans are shown: ${problem}`);
  return plans.map(({ name, price, period, summary, includes }) => ({ name, price, ...(period !== undefined ? { period } : {}), ...(summary !== undefined ? { summary } : {}), includes }));
}

/** What each shown plan gives, by name. Null where nothing is sold: limits are not applied there, so the page must not name any. */
export function planLimitLines(env: Env = process.env): Record<string, string[]> | null {
  const setup = billingSetup(env);
  return setup.on ? Object.fromEntries(setup.plans.map((plan) => [plan.name, [...(plan.trialDays ? [`${plan.trialDays} days free to begin with`] : []), ...planLines(plan)]])) : null;
}

/** Title, description, address and robots for one public page. `index: false` keeps drafts and result pages out of search engines. */
export function pageMeta(input: { title: string; description: string; path: string; index?: boolean }): Metadata {
  const title = input.path === "/" ? `${SITE_NAME}: ${input.title}` : `${input.title} · ${SITE_NAME}`;
  const index = input.index !== false && siteOrigin() !== null;
  return {
    title,
    description: input.description,
    alternates: siteOrigin() ? { canonical: input.path } : undefined,
    robots: { index, follow: index },
    openGraph: { title, description: input.description, siteName: SITE_NAME, type: "website", ...(siteOrigin() ? { url: input.path } : {}) },
  };
}
